import React, { useCallback } from 'react';
import { deleteField } from 'firebase/firestore';
import { RecurrenceEditScope, Task, TaskList } from '../types/models';
import { HouseholdStateSnapshot } from './seedData';
import {
  applyRecurringTaskDelete,
  applyRecurringTaskUpdate,
  applyTaskUpdate,
  buildAcceptedTaskPatch,
  buildDeclinedTaskPatch,
  buildRecurringOccurrenceId,
  completeOrReopenTask,
} from '../lib/taskTransitions';
import { getNextOccurrenceDate } from '../lib/recurrence';
import { getTodayString, getTomorrowString, toLocalDateString } from '../lib/dateUtils';
import {
  buildChangedFieldsPatch,
  makeId,
  mergeReminderSentState,
} from './storeHelpers';
import { scheduleDeferredAttachmentCleanup } from '../lib/attachmentReconciliation';
import { deleteNoteImageFromStorage } from '../lib/storage';

export interface UseTaskActionsArgs {
  isLiveFirebase: boolean;
  currentUserUid: string;
  currentUserDisplayName: string;
  activeHouseholdId: string;
  visibleLists: TaskList[];
  snapshotRef: React.MutableRefObject<HouseholdStateSnapshot>;
  setSnapshot: React.Dispatch<React.SetStateAction<HouseholdStateSnapshot>>;
  syncDoc: (colName: string, docId: string, data: unknown) => Promise<boolean>;
  patchDoc: (colName: string, docId: string, patch: Record<string, unknown>) => Promise<boolean>;
  removeDoc: (colName: string, docId: string) => Promise<boolean>;
  pushToast: (message: string, undoLabel?: string, onUndo?: () => void) => void;
}

const SKIP_CALENDAR_META = new Set(['googleCalendarEventId', 'googleCalendarSyncedAt']);

export function useTaskActions({
  isLiveFirebase,
  currentUserUid,
  currentUserDisplayName,
  activeHouseholdId,
  visibleLists,
  snapshotRef,
  setSnapshot,
  syncDoc,
  patchDoc,
  removeDoc,
  pushToast,
}: UseTaskActionsArgs) {
  const createTask = useCallback(
    (input: Partial<Task> & { title: string }): Task => {
      const now = new Date().toISOString();
      const targetListId = input.listId || visibleLists[0]?.id || 'list-household';
      const targetList = snapshotRef.current.lists.find((l) => l.id === targetListId);
      const requestedAssignee = input.assigneeId || currentUserUid;
      const isAssignedToOther = requestedAssignee !== currentUserUid;

      const isPrivate = isAssignedToOther
        ? false
        : input.isPrivate ?? targetList?.isPrivate ?? false;

      const task: Task = {
        id: makeId('task'),
        householdId: activeHouseholdId,
        listId: targetListId,
        isPrivate,
        ownerId: currentUserUid,
        assigneeId: isPrivate ? currentUserUid : requestedAssignee,
        sharedAssigneeIds: input.sharedAssigneeIds,
        assignmentStatus: isAssignedToOther ? 'pending' : 'accepted',
        assignedByUid: isAssignedToOther ? currentUserUid : null,
        declineReason: null,
        watcherUids: input.watcherUids,
        title: input.title.trim(),
        notes: input.notes || '',
        attachments: input.attachments || [],
        tagIds: input.tagIds || [],
        subtasks: input.subtasks || [],
        status: input.status || 'todo',
        isSomeday: Boolean(input.isSomeday),
        scheduledDate: input.isSomeday
          ? null
          : input.scheduledDate === undefined
            ? getTodayString()
            : input.scheduledDate,
        scheduledTime: input.isSomeday ? null : input.scheduledTime ?? null,
        durationMinutes: input.durationMinutes ?? null,
        complexity: input.complexity ?? null,
        priority: input.priority ?? 'none',
        bandwidthOverridePct: input.bandwidthOverridePct ?? null,
        actualBandwidthPct: null,
        recurrence: input.recurrence ?? null,
        recurrenceSeriesId: input.recurrence
          ? input.recurrenceSeriesId || makeId('series')
          : input.recurrenceSeriesId ?? null,
        reminders: input.reminders || [],
        googleCalendarEventId: null,
        gmailSource: input.gmailSource ?? null,
        completedAt: input.completedAt ?? null,
        updatedByUid: currentUserUid,
        createdAt: now,
        updatedAt: now,
      };

      setSnapshot((prev) => ({ ...prev, tasks: [task, ...prev.tasks] }));
      void syncDoc('tasks', task.id, task);

      if (isAssignedToOther) {
        const assignee = snapshotRef.current.users[task.assigneeId];
        pushToast(`Sent task to ${assignee?.displayName || 'member'} (awaiting acceptance)`);
      }

      return task;
    },
    [visibleLists, activeHouseholdId, currentUserUid, snapshotRef, setSnapshot, syncDoc, pushToast]
  );

  const updateTask = useCallback(
    (taskId: string, patch: Partial<Task>, scope?: RecurrenceEditScope) => {
      const now = new Date().toISOString();
      const allTasks = snapshotRef.current.tasks;
      const existing = allTasks.find((t) => t.id === taskId);
      if (!existing) return;

      if (scope) {
        const { updatedTasks, createdTasks, reassignedToOther, nextAssignee, targetTitle } =
          applyRecurringTaskUpdate(
            allTasks,
            taskId,
            { ...patch, updatedByUid: currentUserUid },
            scope,
            currentUserUid,
            getTodayString(),
            now,
            () => makeId('task'),
            () => makeId('series')
          );

        const updatedById = new Map(updatedTasks.map((t) => [t.id, t]));
        setSnapshot((prev) => ({
          ...prev,
          tasks: [...createdTasks, ...prev.tasks.map((t) => updatedById.get(t.id) ?? t)],
        }));

        const existingById = new Map(allTasks.map((t) => [t.id, t]));
        updatedTasks.forEach((t) => {
          const prevTask = existingById.get(t.id);
          if (!prevTask) {
            void syncDoc('tasks', t.id, t);
            return;
          }
          const fieldPatch = buildChangedFieldsPatch(prevTask, t, {
            skipKeys: SKIP_CALENDAR_META,
            deletedValue: deleteField(),
          });
          void patchDoc('tasks', t.id, fieldPatch);
        });
        createdTasks.forEach((t) => void syncDoc('tasks', t.id, t));

        if (reassignedToOther) {
          const target = snapshotRef.current.users[nextAssignee];
          pushToast(`Assigned "${targetTitle}" to ${target?.displayName || 'member'}`);
        } else if (scope === 'this' && createdTasks.length > 0 && createdTasks[0].scheduledDate) {
          pushToast(
            `Updated this occurrence — next repeat scheduled for ${createdTasks[0].scheduledDate}`
          );
        } else if (scope === 'all' && updatedTasks.length > 1) {
          pushToast(`Updated all ${updatedTasks.length} instances of "${targetTitle}"`);
        } else if (scope === 'following' && updatedTasks.length > 1) {
          pushToast(`Updated this and ${updatedTasks.length - 1} following occurrences`);
        }
        return;
      }

      const mergedRemindersPatch =
        patch.reminders !== undefined
          ? { reminders: mergeReminderSentState(existing.reminders || [], patch.reminders) }
          : {};
      const effectivePatch: Partial<Task> = {
        ...patch,
        ...mergedRemindersPatch,
        updatedByUid: currentUserUid,
        ...(!existing.recurrence &&
        patch.recurrence &&
        !existing.recurrenceSeriesId &&
        !patch.recurrenceSeriesId
          ? { recurrenceSeriesId: makeId('series') }
          : {}),
      };

      const { updated, reassignedToOther, nextAssignee } = applyTaskUpdate(
        existing,
        effectivePatch,
        currentUserUid,
        now
      );

      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? updated : t)),
      }));

      const fieldPatch = buildChangedFieldsPatch(existing, updated, {
        skipKeys: SKIP_CALENDAR_META,
        deletedValue: deleteField(),
      });
      void patchDoc('tasks', taskId, fieldPatch);
      if (reassignedToOther) {
        const target = snapshotRef.current.users[nextAssignee];
        pushToast(`Assigned "${updated.title}" to ${target?.displayName || 'member'}`);
      }
    },
    [currentUserUid, snapshotRef, setSnapshot, syncDoc, patchDoc, pushToast]
  );

  const acceptAssignedTask = useCallback(
    (taskId: string, keepAssignerAsWatcher = false) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const { patch, addedWatcherUid } = buildAcceptedTaskPatch(
        target,
        currentUserUid,
        keepAssignerAsWatcher
      );

      updateTask(taskId, patch);

      if (addedWatcherUid) {
        const sender = snapshotRef.current.users[addedWatcherUid];
        pushToast(`Task accepted — ${sender?.displayName || 'assigner'} will be notified when done`);
      } else {
        pushToast('Task accepted and added to your schedule');
      }
    },
    [currentUserUid, snapshotRef, updateTask, pushToast]
  );

  const declineAssignedTask = useCallback(
    (taskId: string, reason?: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const { patch, undoPatch, returnToUid } = buildDeclinedTaskPatch(
        target,
        currentUserUid,
        currentUserDisplayName,
        reason
      );
      const sender = snapshotRef.current.users[returnToUid];

      updateTask(taskId, patch);

      pushToast(
        `Declined "${target.title}" — returned to ${sender?.displayName || 'sender'}`,
        'Undo',
        () => {
          updateTask(taskId, undoPatch);
        }
      );
    },
    [currentUserUid, currentUserDisplayName, snapshotRef, updateTask, pushToast]
  );

  const reclaimDeclinedTask = useCallback(
    (taskId: string) => {
      updateTask(taskId, {
        assignmentStatus: 'accepted',
        declineReason: null,
        declinedByUid: null,
      });
      pushToast('Added task back to your schedule');
    },
    [updateTask, pushToast]
  );

  const clearCompletedToday = useCallback(
    (taskIds: string[]) => {
      if (taskIds.length === 0) return;
      const now = new Date().toISOString();
      const idSet = new Set(taskIds);
      const updatedTasks: Task[] = [];
      for (const t of snapshotRef.current.tasks) {
        if (idSet.has(t.id)) {
          updatedTasks.push({
            ...t,
            clearedFromTodayAt: now,
            updatedByUid: currentUserUid,
            updatedAt: now,
          });
        }
      }
      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          idSet.has(t.id)
            ? { ...t, clearedFromTodayAt: now, updatedByUid: currentUserUid, updatedAt: now }
            : t
        ),
      }));
      updatedTasks.forEach((u) =>
        void patchDoc('tasks', u.id, {
          clearedFromTodayAt: now,
          updatedByUid: currentUserUid,
          updatedAt: now,
        })
      );

      pushToast(
        `Cleared ${taskIds.length} completed ${taskIds.length === 1 ? 'task' : 'tasks'} from Today`,
        'Undo',
        () => {
          const restoreAt = new Date().toISOString();
          const restoredIds = snapshotRef.current.tasks
            .filter((t) => idSet.has(t.id))
            .map((t) => t.id);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) =>
              idSet.has(t.id)
                ? {
                    ...t,
                    clearedFromTodayAt: null,
                    updatedByUid: currentUserUid,
                    updatedAt: restoreAt,
                  }
                : t
            ),
          }));
          restoredIds.forEach((id) =>
            void patchDoc('tasks', id, {
              clearedFromTodayAt: null,
              updatedByUid: currentUserUid,
              updatedAt: restoreAt,
            })
          );
        }
      );
    },
    [currentUserUid, snapshotRef, setSnapshot, patchDoc, pushToast]
  );

  const archiveTask = useCallback(
    (taskId: string) => {
      const existing = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!existing || existing.archived) return;
      const now = new Date().toISOString();
      const archived: Task = {
        ...existing,
        archived: true,
        updatedByUid: currentUserUid,
        updatedAt: now,
      };
      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === taskId ? archived : t)),
      }));
      void patchDoc('tasks', taskId, {
        archived: true,
        updatedByUid: currentUserUid,
        updatedAt: now,
      });
      pushToast(`Archived "${existing.title}"`, 'Undo', () => {
        const undoNow = new Date().toISOString();
        setSnapshot((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId
              ? { ...t, archived: false, updatedByUid: currentUserUid, updatedAt: undoNow }
              : t
          ),
        }));
        void patchDoc('tasks', taskId, {
          archived: false,
          updatedByUid: currentUserUid,
          updatedAt: undoNow,
        });
      });
    },
    [currentUserUid, snapshotRef, setSnapshot, patchDoc, pushToast]
  );

  const deleteTask = useCallback(
    (taskId: string, scope?: RecurrenceEditScope) => {
      const allTasks = snapshotRef.current.tasks;
      const existing = allTasks.find((t) => t.id === taskId);
      if (!existing) return;

      if (scope) {
        const now = new Date().toISOString();
        const { deletedTasks, updatedTasks, createdTasks } = applyRecurringTaskDelete(
          allTasks,
          taskId,
          scope,
          currentUserUid,
          getTodayString(),
          now,
          () => makeId('task'),
          () => makeId('series')
        );

        const deletedIds = new Set(deletedTasks.map((t) => t.id));
        const updatedById = new Map(updatedTasks.map((t) => [t.id, t]));
        const previousById = new Map(
          updatedTasks
            .map((u) => allTasks.find((orig) => orig.id === u.id))
            .filter((t): t is Task => Boolean(t))
            .map((t) => [t.id, t])
        );
        const createdIds = new Set(createdTasks.map((t) => t.id));

        setSnapshot((prev) => ({
          ...prev,
          tasks: [
            ...createdTasks,
            ...prev.tasks
              .filter((t) => !deletedIds.has(t.id))
              .map((t) => updatedById.get(t.id) ?? t),
          ],
        }));

        deletedTasks.forEach((t) => void removeDoc('tasks', t.id));
        const existingById = new Map(allTasks.map((t) => [t.id, t]));
        updatedTasks.forEach((t) => {
          const prevTask = existingById.get(t.id);
          if (!prevTask) {
            void syncDoc('tasks', t.id, t);
            return;
          }
          const fieldPatch = buildChangedFieldsPatch(prevTask, t, {
            skipKeys: SKIP_CALENDAR_META,
            deletedValue: deleteField(),
          });
          void patchDoc('tasks', t.id, fieldPatch);
        });
        createdTasks.forEach((t) => void syncDoc('tasks', t.id, t));

        const toastMessage =
          scope === 'this' && createdTasks.length > 0 && createdTasks[0].scheduledDate
            ? `Skipped "${existing.title}" — next repeat on ${createdTasks[0].scheduledDate}`
            : scope === 'all' && deletedTasks.length > 1
            ? `Deleted all ${deletedTasks.length} instances of "${existing.title}"`
            : scope === 'following'
            ? `Deleted "${existing.title}" and all following occurrences`
            : `Deleted "${existing.title}"`;

        const cancelScopedCleanup = scheduleDeferredAttachmentCleanup({
          deletedItems: deletedTasks,
          getRemainingState: () => ({
            tasks: snapshotRef.current.tasks,
            notes: snapshotRef.current.notes,
          }),
          deleteFromStorage: (p) => void deleteNoteImageFromStorage(p),
        });

        pushToast(toastMessage, 'Undo', () => {
          cancelScopedCleanup();
          const undoNow = new Date().toISOString();
          const restoredDeleted = deletedTasks.map((t) => ({
            ...t,
            googleCalendarEventId: null,
            googleCalendarSyncedAt: null,
            updatedByUid: currentUserUid,
            updatedAt: undoNow,
          }));
          const restoredPrevById = new Map<string, Task>();
          previousById.forEach((t, id) => {
            restoredPrevById.set(id, {
              ...t,
              updatedByUid: currentUserUid,
              updatedAt: undoNow,
            });
          });
          setSnapshot((prev) => ({
            ...prev,
            tasks: [
              ...restoredDeleted,
              ...prev.tasks
                .filter((t) => !createdIds.has(t.id))
                .map((t) => restoredPrevById.get(t.id) ?? t),
            ],
          }));
          createdTasks.forEach((t) => void removeDoc('tasks', t.id));
          restoredDeleted.forEach((t) => void syncDoc('tasks', t.id, t));
          restoredPrevById.forEach((t) => void syncDoc('tasks', t.id, t));
        });
        return;
      }

      setSnapshot((prev) => ({ ...prev, tasks: prev.tasks.filter((t) => t.id !== taskId) }));
      void removeDoc('tasks', taskId);
      const cancelSingleCleanup = scheduleDeferredAttachmentCleanup({
        deletedItems: [existing],
        getRemainingState: () => ({
          tasks: snapshotRef.current.tasks,
          notes: snapshotRef.current.notes,
        }),
        deleteFromStorage: (p) => void deleteNoteImageFromStorage(p),
      });
      pushToast(`Deleted "${existing.title}"`, 'Undo', () => {
        cancelSingleCleanup();
        const restored: Task = {
          ...existing,
          googleCalendarEventId: null,
          googleCalendarSyncedAt: null,
          updatedByUid: currentUserUid,
          updatedAt: new Date().toISOString(),
        };
        setSnapshot((prev) => ({ ...prev, tasks: [restored, ...prev.tasks] }));
        void syncDoc('tasks', restored.id, restored);
      });
    },
    [currentUserUid, snapshotRef, setSnapshot, removeDoc, pushToast, syncDoc, patchDoc]
  );

  const toggleTaskComplete = useCallback(
    (taskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const todayStr = getTodayString();

      const { completedTask, nextRecurringTask, reopenPatch } = completeOrReopenTask(
        target,
        todayStr,
        nowIso,
        () => makeId('task'),
        currentUserUid
      );

      if (reopenPatch) {
        updateTask(taskId, reopenPatch);
        // In live Firebase mode, onTaskWrittenRecurringSpawn cleans up the untouched spawned doc server-side (N2 Option A).
        // In local Preview/Demo mode, remove the untouched spawned next occurrence locally.
        if (!isLiveFirebase && target.recurrence) {
          const seriesId = target.recurrenceSeriesId || target.id;
          const completedDay = target.completedAt
            ? toLocalDateString(new Date(target.completedAt))
            : todayStr;
          const spawnedDate = getNextOccurrenceDate(target.scheduledDate, completedDay, target.recurrence);
          if (spawnedDate) {
            const spawnedId = buildRecurringOccurrenceId(seriesId, spawnedDate);
            const spawned = snapshotRef.current.tasks.find((t) => t.id === spawnedId);
            if (spawned && spawned.status === 'todo' && spawned.createdAt === spawned.updatedAt) {
              setSnapshot((prev) => ({
                ...prev,
                tasks: prev.tasks.filter((t) => t.id !== spawnedId),
              }));
              void removeDoc('tasks', spawnedId);
            }
          }
        }
        return;
      }
      if (!completedTask) return;
      const stampedCompletedTask: Task = {
        ...completedTask,
        updatedByUid: currentUserUid,
      };

      // In live Firebase mode, onTaskWrittenRecurringSpawn creates the next recurring occurrence
      // server-side (preserving original ownerId + 'accepted' status and eliminating multi-device races).
      const shouldSpawnLocally = !isLiveFirebase && Boolean(nextRecurringTask);
      const alreadyHasNext = Boolean(
        shouldSpawnLocally &&
          nextRecurringTask &&
          snapshotRef.current.tasks.some((t) => t.id === nextRecurringTask.id)
      );

      setSnapshot((prev) => ({
        ...prev,
        tasks: [
          ...(shouldSpawnLocally && nextRecurringTask && !alreadyHasNext ? [nextRecurringTask] : []),
          ...prev.tasks.map((t) => (t.id === taskId ? stampedCompletedTask : t)),
        ],
      }));
      void patchDoc(
        'tasks',
        stampedCompletedTask.id,
        buildChangedFieldsPatch(target, stampedCompletedTask, {
          skipKeys: SKIP_CALENDAR_META,
          deletedValue: deleteField(),
        })
      );
      if (nextRecurringTask) {
        if (shouldSpawnLocally && !alreadyHasNext) {
          void syncDoc('tasks', nextRecurringTask.id, nextRecurringTask);
        }
        pushToast(`Completed! Next occurrence scheduled for ${nextRecurringTask.scheduledDate}`);
      } else {
        pushToast(`Completed "${target.title}"`, 'Undo', () => {
          updateTask(taskId, {
            status: 'todo',
            completedAt: null,
            clearedFromTodayAt: null,
            actualBandwidthPct: null,
          });
        });
      }
    },
    [isLiveFirebase, currentUserUid, snapshotRef, setSnapshot, syncDoc, patchDoc, removeDoc, pushToast, updateTask]
  );

  const pushTaskToTomorrow = useCallback(
    (taskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const base =
        target.scheduledDate && target.scheduledDate >= getTodayString()
          ? target.scheduledDate
          : getTodayString();
      const nextDay = getTomorrowString(base);
      const prevDate = target.scheduledDate;
      updateTask(taskId, { scheduledDate: nextDay });
      pushToast(`Pushed "${target.title}" to tomorrow`, 'Undo', () => {
        updateTask(taskId, { scheduledDate: prevDate });
      });
    },
    [snapshotRef, updateTask, pushToast]
  );

  const moveTaskToDate = useCallback(
    (taskId: string, dateStr: string) => {
      updateTask(taskId, { scheduledDate: dateStr });
    },
    [updateTask]
  );

  const toggleSubtask = useCallback(
    (taskId: string, subtaskId: string) => {
      const target = snapshotRef.current.tasks.find((t) => t.id === taskId);
      if (!target) return;
      const subtasks = target.subtasks.map((st) =>
        st.id === subtaskId ? { ...st, done: !st.done } : st
      );
      updateTask(taskId, { subtasks });
    },
    [snapshotRef, updateTask]
  );

  const setTaskActualBandwidth = useCallback(
    (taskId: string, actualPct: number | null) => {
      updateTask(taskId, { actualBandwidthPct: actualPct });
    },
    [updateTask]
  );

  return {
    createTask,
    updateTask,
    acceptAssignedTask,
    declineAssignedTask,
    reclaimDeclinedTask,
    clearCompletedToday,
    archiveTask,
    deleteTask,
    toggleTaskComplete,
    pushTaskToTomorrow,
    moveTaskToDate,
    toggleSubtask,
    setTaskActualBandwidth,
  };
}
