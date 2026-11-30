import { Task } from '../types/models';
import { getNextOccurrenceDate } from './recurrence';

/**
 * Pure state-transition helpers for Task updates, assignment accept/decline/undo,
 * and completion / recurring task spawning. Kept side-effect-free for unit testing.
 */

export function applyTaskUpdate(
  existing: Task,
  patch: Partial<Task>,
  currentUserUid: string,
  nowIso: string
): { updated: Task; reassignedToOther: boolean; nextAssignee: string } {
  const nextAssignee = patch.assigneeId ?? existing.assigneeId;
  const isDeclineAction = patch.assignmentStatus === 'declined';
  const reassignedToOther =
    !isDeclineAction &&
    patch.assigneeId !== undefined &&
    patch.assigneeId !== existing.assigneeId &&
    patch.assigneeId !== currentUserUid;

  const assignmentPatch: Partial<Task> = reassignedToOther
    ? {
        isPrivate: false,
        assignmentStatus: 'pending',
        assignedByUid: currentUserUid,
        declinedByUid: null,
        declineReason: null,
      }
    : patch.assignmentStatus === undefined &&
      nextAssignee === currentUserUid &&
      patch.assigneeId === currentUserUid &&
      existing.assignmentStatus === 'declined'
    ? { assignmentStatus: 'accepted', declineReason: null, declinedByUid: null }
    : {};

  const updated: Task = {
    ...existing,
    ...patch,
    ...assignmentPatch,
    updatedAt: nowIso,
  };

  return { updated, reassignedToOther, nextAssignee };
}

export function buildAcceptedTaskPatch(
  target: Task,
  currentUserUid: string,
  keepAssignerAsWatcher = false
): { patch: Partial<Task>; addedWatcherUid: string | null } {
  const senderUid = target.assignedByUid || target.ownerId;
  const existingWatchers = target.watcherUids || [];
  const shouldWatch = Boolean(keepAssignerAsWatcher && senderUid && senderUid !== currentUserUid);
  const nextWatchers = shouldWatch
    ? Array.from(new Set([...existingWatchers, senderUid]))
    : existingWatchers;

  return {
    patch: {
      assignmentStatus: 'accepted',
      declineReason: null,
      watcherUids: nextWatchers,
    },
    addedWatcherUid: shouldWatch ? senderUid : null,
  };
}

export function buildDeclinedTaskPatch(
  target: Task,
  currentUserUid: string,
  currentUserDisplayName: string,
  reason?: string
): {
  patch: Partial<Task>;
  undoPatch: Partial<Task>;
  returnToUid: string;
} {
  const returnToUid = target.assignedByUid || target.ownerId;
  const prevAssigneeId = target.assigneeId;
  const prevAssignedByUid = target.assignedByUid;

  return {
    returnToUid,
    patch: {
      assignmentStatus: 'declined',
      assigneeId: returnToUid,
      declinedByUid: currentUserUid,
      declineReason: reason?.trim() || `Declined by ${currentUserDisplayName}`,
    },
    undoPatch: {
      assignmentStatus: 'pending',
      assigneeId: prevAssigneeId,
      assignedByUid: prevAssignedByUid ?? returnToUid,
      declinedByUid: null,
      declineReason: null,
    },
  };
}

export function completeOrReopenTask(
  target: Task,
  todayStr: string,
  nowIso: string,
  makeNextId: () => string
): {
  completedTask?: Task;
  nextRecurringTask?: Task | null;
  reopenPatch?: Partial<Task>;
} {
  if (target.status !== 'todo') {
    return {
      reopenPatch: {
        status: 'todo',
        completedAt: null,
        clearedFromTodayAt: null,
        actualBandwidthPct: null,
      },
    };
  }

  const completedTask: Task = {
    ...target,
    status: 'done',
    assignmentStatus: 'accepted',
    completedAt: nowIso,
    updatedAt: nowIso,
  };

  let nextRecurringTask: Task | null = null;
  if (target.recurrence) {
    const nextDate = getNextOccurrenceDate(target.scheduledDate, todayStr, target.recurrence);
    if (nextDate) {
      nextRecurringTask = {
        ...target,
        id: makeNextId(),
        status: 'todo',
        assignmentStatus: 'accepted',
        scheduledDate: nextDate,
        subtasks: target.subtasks.map((st) => ({ ...st, done: false })),
        actualBandwidthPct: null,
        completedAt: null,
        clearedFromTodayAt: null,
        googleCalendarEventId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }
  }

  return { completedTask, nextRecurringTask };
}
