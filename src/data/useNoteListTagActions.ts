import React, { useCallback } from 'react';
import { arrayRemove, deleteField, doc, writeBatch } from 'firebase/firestore';
import { Note, NoteList, Tag, Task, TaskList } from '../types/models';
import { HouseholdStateSnapshot } from './seedData';
import { getFirebaseDb } from '../lib/firebase';
import { TickTickImportPreview } from '../lib/ticktickImport';
import { buildTickTickImportRecords } from './ticktickStoreImport';
import { buildChangedFieldsPatch, makeId, stripUndefined } from './storeHelpers';
import { planListDeletion } from '../lib/listDeletion';
import { scheduleDeferredAttachmentCleanup } from '../lib/attachmentReconciliation';
import { deleteAttachmentFromStorage, deleteNoteImageFromStorage } from '../lib/storage';
import { captureAppError } from '../lib/monitoring';

export interface UseNoteListTagActionsArgs {
  isLiveFirebase: boolean;
  currentUserUid: string;
  activeHouseholdId: string;
  visibleLists: TaskList[];
  snapshotRef: React.MutableRefObject<HouseholdStateSnapshot>;
  setSnapshot: React.Dispatch<React.SetStateAction<HouseholdStateSnapshot>>;
  createTask: (input: Partial<Task> & { title: string }) => Task;
  syncDoc: (colName: string, docId: string, data: unknown) => Promise<boolean>;
  patchDoc: (colName: string, docId: string, patch: Record<string, unknown>) => Promise<boolean>;
  removeDoc: (colName: string, docId: string) => Promise<boolean>;
  pushToast: (message: string, undoLabel?: string, onUndo?: () => void) => void;
}

export function useNoteListTagActions({
  isLiveFirebase,
  currentUserUid,
  activeHouseholdId,
  visibleLists,
  snapshotRef,
  setSnapshot,
  createTask,
  syncDoc,
  patchDoc,
  removeDoc,
  pushToast,
}: UseNoteListTagActionsArgs) {
  const createNote = useCallback(
    (input: Partial<Note> & { title: string }): Note => {
      const now = new Date().toISOString();
      const note: Note = {
        id: makeId('note'),
        householdId: activeHouseholdId,
        ownerId: currentUserUid,
        noteListId: input.noteListId ?? null,
        assignedUserIds: input.assignedUserIds || [],
        isPrivate: input.isPrivate ?? false,
        pinned: input.pinned ?? false,
        title: input.title.trim() || 'Untitled Note',
        content: input.content || '',
        color: input.color ?? null,
        tagIds: input.tagIds || [],
        checklist: input.checklist || [],
        attachments: input.attachments || [],
        customFields: input.customFields || [],
        updatedByUid: currentUserUid,
        createdAt: now,
        updatedAt: now,
      };
      setSnapshot((prev) => ({ ...prev, notes: [note, ...prev.notes] }));
      void syncDoc('notes', note.id, note);
      return note;
    },
    [activeHouseholdId, currentUserUid, setSnapshot, syncDoc]
  );

  const updateNote = useCallback(
    (noteId: string, patch: Partial<Note>) => {
      const existing = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: Note = {
        ...existing,
        ...patch,
        updatedByUid: currentUserUid,
        updatedAt: now,
      };
      setSnapshot((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === noteId ? updated : n)),
      }));
      void patchDoc(
        'notes',
        noteId,
        buildChangedFieldsPatch(existing, updated, { deletedValue: deleteField() })
      );
    },
    [currentUserUid, snapshotRef, setSnapshot, patchDoc]
  );

  const deleteNote = useCallback(
    (noteId: string) => {
      const existing = snapshotRef.current.notes.find((n) => n.id === noteId);
      setSnapshot((prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }));
      void removeDoc('notes', noteId);
      if (existing) {
        const cancelNoteStorageCleanup = scheduleDeferredAttachmentCleanup({
          deletedItems: [existing],
          getRemainingState: () => ({
            tasks: snapshotRef.current.tasks,
            notes: snapshotRef.current.notes,
          }),
          deleteFromStorage: (p) => void deleteAttachmentFromStorage(p),
        });
        pushToast(`Deleted note "${existing.title}"`, 'Undo', () => {
          cancelNoteStorageCleanup();
          const restored: Note = {
            ...existing,
            updatedByUid: currentUserUid,
            updatedAt: new Date().toISOString(),
          };
          setSnapshot((prev) => ({ ...prev, notes: [restored, ...prev.notes] }));
          void syncDoc('notes', restored.id, restored);
        });
      }
    },
    [currentUserUid, snapshotRef, setSnapshot, removeDoc, pushToast, syncDoc]
  );

  const toggleNoteChecklistItem = useCallback(
    (noteId: string, itemId: string) => {
      const target = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!target) return;
      const checklist = target.checklist.map((item) =>
        item.id === itemId ? { ...item, done: !item.done } : item
      );
      updateNote(noteId, { checklist });
    },
    [snapshotRef, updateNote]
  );

  const convertNoteToTask = useCallback(
    (
      noteId: string,
      noteOverride?: Partial<Note>,
      options?: { deleteOriginal?: boolean }
    ): Task | null => {
      const stored = snapshotRef.current.notes.find((n) => n.id === noteId);
      if (!stored && !noteOverride) return null;
      const note = stored ? { ...stored, ...noteOverride } : (noteOverride as Note);
      const fieldNotes = (note.customFields || []).map((f) => `${f.label}: ${f.value}`).join('\n');
      const combinedNotes = [note.content || '', fieldNotes].filter(Boolean).join('\n\n');
      const created = createTask({
        title: note.title || 'Untitled Note',
        notes: combinedNotes,
        attachments: note.attachments || [],
        isPrivate: Boolean(note.isPrivate),
        tagIds: note.tagIds || [],
        subtasks: (note.checklist || []).map((c) => ({
          id: makeId('st'),
          title: c.text,
          done: c.done,
        })),
      });
      if (options?.deleteOriginal && stored) {
        setSnapshot((prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }));
        void removeDoc('notes', noteId);
        pushToast(`Converted "${created.title}" to a task`, 'Restore Note', () => {
          const restored: Note = {
            ...stored,
            updatedByUid: currentUserUid,
            updatedAt: new Date().toISOString(),
          };
          setSnapshot((prev) => ({
            ...prev,
            notes: [restored, ...prev.notes.filter((n) => n.id !== restored.id)],
          }));
          void syncDoc('notes', restored.id, restored);
        });
      } else {
        pushToast(`Copied "${created.title}" to a task`);
      }
      return created;
    },
    [currentUserUid, snapshotRef, createTask, setSnapshot, removeDoc, syncDoc, pushToast]
  );

  const createList = useCallback(
    (input: Omit<TaskList, 'id' | 'householdId' | 'ownerId' | 'order'>): TaskList => {
      const list: TaskList = {
        ...input,
        id: makeId('list'),
        householdId: activeHouseholdId,
        ownerId: currentUserUid,
        order: snapshotRef.current.lists.length,
      };
      setSnapshot((prev) => ({ ...prev, lists: [...prev.lists, list] }));
      void syncDoc('lists', list.id, list);
      return list;
    },
    [activeHouseholdId, currentUserUid, snapshotRef, setSnapshot, syncDoc]
  );

  const updateList = useCallback(
    (listId: string, patch: Partial<TaskList>) => {
      const existing = snapshotRef.current.lists.find((l) => l.id === listId);
      if (!existing) return;
      const updated: TaskList = { ...existing, ...patch };
      setSnapshot((prev) => ({
        ...prev,
        lists: prev.lists.map((l) => (l.id === listId ? updated : l)),
      }));
      void patchDoc(
        'lists',
        listId,
        buildChangedFieldsPatch(existing, updated, { deletedValue: deleteField() })
      );
    },
    [snapshotRef, setSnapshot, patchDoc]
  );

  const deleteList = useCallback(
    (listId: string, options?: { taskAction?: 'move' | 'delete'; targetListId?: string }) => {
      const taskAction = options?.taskAction ?? 'move';
      const plan = planListDeletion({
        listId,
        allLists: snapshotRef.current.lists,
        visibleLists,
        allTasks: snapshotRef.current.tasks,
        currentUserUid,
        activeHouseholdId,
        taskAction,
        targetListId: options?.targetListId,
        makeListId: () => makeId('list'),
      });
      if (plan.error) {
        pushToast(plan.error);
        return;
      }
      if (!plan.targetList) return;

      const { targetList, fallbackList, createdFallbackList, tasksToDelete, tasksToMove } = plan;
      const fallbackId = fallbackList?.id || '';
      const now = new Date().toISOString();
      const deletedIds = new Set(tasksToDelete.map((t) => t.id));
      const movedIds = new Set(tasksToMove.map((t) => t.id));

      setSnapshot((prev) => ({
        ...prev,
        lists: [
          ...prev.lists.filter((l) => l.id !== listId),
          ...(createdFallbackList ? [createdFallbackList] : []),
        ],
        tasks: prev.tasks
          .filter((t) => !deletedIds.has(t.id))
          .map((t) =>
            movedIds.has(t.id)
              ? { ...t, listId: fallbackId, updatedByUid: currentUserUid, updatedAt: now }
              : t
          ),
      }));

      const commitBatchOps = async (
        ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
        context: string
      ) => {
        if (!isLiveFirebase || ops.length === 0) return;
        const db = getFirebaseDb();
        if (!db) return;
        const CHUNK_SIZE = 450;
        try {
          for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
            const batch = writeBatch(db);
            for (const op of ops.slice(i, i + CHUNK_SIZE)) {
              op(batch);
            }
            await batch.commit();
          }
        } catch (err) {
          captureAppError(err, { action: context, listId });
        }
      };

      const deleteOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      if (createdFallbackList) {
        deleteOps.push((batch) =>
          batch.set(
            doc(getFirebaseDb()!, 'lists', createdFallbackList.id),
            stripUndefined(createdFallbackList as unknown as Record<string, unknown>)
          )
        );
      }
      for (const t of tasksToDelete) {
        deleteOps.push((batch) => batch.delete(doc(getFirebaseDb()!, 'tasks', t.id)));
      }
      for (const t of tasksToMove) {
        deleteOps.push((batch) =>
          batch.update(doc(getFirebaseDb()!, 'tasks', t.id), {
            listId: fallbackId,
            updatedByUid: currentUserUid,
            updatedAt: now,
          })
        );
      }
      deleteOps.push((batch) => batch.delete(doc(getFirebaseDb()!, 'lists', listId)));
      const deletePromise = commitBatchOps(deleteOps, 'deleteList');

      // Defer Storage cleanup until after the Undo toast window expires (cancelled if Undo is clicked)
      const cancelListStorageCleanup = scheduleDeferredAttachmentCleanup({
        deletedItems: tasksToDelete,
        getRemainingState: () => ({
          tasks: snapshotRef.current.tasks,
          notes: snapshotRef.current.notes,
        }),
        deleteFromStorage: (p) => void deleteNoteImageFromStorage(p),
      });

      const toastMessage =
        taskAction === 'delete'
          ? tasksToDelete.length > 0 && tasksToMove.length > 0 && fallbackList
            ? `Deleted "${targetList.name}" and ${tasksToDelete.length} own ${tasksToDelete.length === 1 ? 'task' : 'tasks'} · moved ${tasksToMove.length} shared ${tasksToMove.length === 1 ? 'task' : 'tasks'} to ${fallbackList.name}`
            : tasksToDelete.length > 0
              ? `Deleted "${targetList.name}" and ${tasksToDelete.length} ${tasksToDelete.length === 1 ? 'task' : 'tasks'}`
              : tasksToMove.length > 0 && fallbackList
                ? `Deleted "${targetList.name}" · moved ${tasksToMove.length} shared ${tasksToMove.length === 1 ? 'task' : 'tasks'} to ${fallbackList.name}`
                : `Deleted "${targetList.name}"`
          : tasksToMove.length > 0 && fallbackList
            ? `Deleted "${targetList.name}" · moved ${tasksToMove.length} ${tasksToMove.length === 1 ? 'task' : 'tasks'} to ${fallbackList.name}`
            : `Deleted "${targetList.name}"`;

      pushToast(toastMessage, 'Undo', () => {
        cancelListStorageCleanup();
        const undoNow = new Date().toISOString();
        const restoredList: TaskList = {
          ...targetList,
          ownerId: currentUserUid,
        };
        const restoredTasks = tasksToDelete.map((t) => ({
          ...t,
          googleCalendarEventId: null,
          googleCalendarSyncedAt: null,
          updatedByUid: currentUserUid,
          updatedAt: undoNow,
        }));
        const restoredIds = new Set(restoredTasks.map((t) => t.id));
        setSnapshot((prev) => ({
          ...prev,
          lists: [
            ...prev.lists.filter(
              (l) => l.id !== restoredList.id && l.id !== createdFallbackList?.id
            ),
            restoredList,
          ],
          tasks: [
            ...restoredTasks,
            ...prev.tasks
              .filter((t) => !restoredIds.has(t.id))
              .map((t) =>
                movedIds.has(t.id)
                  ? { ...t, listId: restoredList.id, updatedByUid: currentUserUid, updatedAt: undoNow }
                  : t
              ),
          ],
        }));

        const undoOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [
          (batch) =>
            batch.set(
              doc(getFirebaseDb()!, 'lists', restoredList.id),
              stripUndefined(restoredList as unknown as Record<string, unknown>)
            ),
        ];
        if (createdFallbackList) {
          undoOps.push((batch) =>
            batch.delete(doc(getFirebaseDb()!, 'lists', createdFallbackList.id))
          );
        }
        for (const t of restoredTasks) {
          undoOps.push((batch) =>
            batch.set(
              doc(getFirebaseDb()!, 'tasks', t.id),
              stripUndefined(t as unknown as Record<string, unknown>)
            )
          );
        }
        for (const t of tasksToMove) {
          undoOps.push((batch) =>
            batch.update(doc(getFirebaseDb()!, 'tasks', t.id), {
              listId: restoredList.id,
              updatedByUid: currentUserUid,
              updatedAt: undoNow,
            })
          );
        }
        void deletePromise.then(() => commitBatchOps(undoOps, 'undoDeleteList'));
      });
    },
    [
      isLiveFirebase,
      currentUserUid,
      activeHouseholdId,
      visibleLists,
      snapshotRef,
      setSnapshot,
      pushToast,
    ]
  );

  const createNoteList = useCallback(
    (
      input: Omit<NoteList, 'id' | 'householdId' | 'ownerId' | 'order' | 'createdAt' | 'updatedAt'>
    ): NoteList => {
      const now = new Date().toISOString();
      const noteList: NoteList = {
        ...input,
        id: makeId('nlist'),
        householdId: activeHouseholdId,
        ownerId: currentUserUid,
        order: snapshotRef.current.noteLists.length,
        createdAt: now,
        updatedAt: now,
      };
      setSnapshot((prev) => ({ ...prev, noteLists: [...prev.noteLists, noteList] }));
      void syncDoc('noteLists', noteList.id, noteList);
      return noteList;
    },
    [activeHouseholdId, currentUserUid, snapshotRef, setSnapshot, syncDoc]
  );

  const updateNoteList = useCallback(
    (noteListId: string, patch: Partial<NoteList>) => {
      const existing = snapshotRef.current.noteLists.find((l) => l.id === noteListId);
      if (!existing) return;
      const now = new Date().toISOString();
      const updated: NoteList = { ...existing, ...patch, updatedAt: now };
      setSnapshot((prev) => ({
        ...prev,
        noteLists: prev.noteLists.map((l) => (l.id === noteListId ? updated : l)),
      }));
      void patchDoc(
        'noteLists',
        noteListId,
        buildChangedFieldsPatch(existing, updated, { deletedValue: deleteField() })
      );
    },
    [snapshotRef, setSnapshot, patchDoc]
  );

  const deleteNoteList = useCallback(
    (noteListId: string) => {
      const now = new Date().toISOString();
      const affectedNoteIds = snapshotRef.current.notes
        .filter((n) => n.noteListId === noteListId)
        .map((n) => n.id);
      setSnapshot((prev) => ({
        ...prev,
        noteLists: prev.noteLists.filter((l) => l.id !== noteListId),
        notes: prev.notes.map((n) =>
          n.noteListId === noteListId
            ? { ...n, noteListId: null, updatedByUid: currentUserUid, updatedAt: now }
            : n
        ),
      }));
      affectedNoteIds.forEach((id) =>
        void patchDoc('notes', id, {
          noteListId: null,
          updatedByUid: currentUserUid,
          updatedAt: now,
        })
      );
      void removeDoc('noteLists', noteListId);
    },
    [currentUserUid, snapshotRef, setSnapshot, patchDoc, removeDoc]
  );

  const createTag = useCallback(
    (name: string, color: string): Tag => {
      const tag: Tag = {
        id: makeId('tag'),
        householdId: activeHouseholdId,
        name: name.trim(),
        color,
      };
      setSnapshot((prev) => ({ ...prev, tags: [...prev.tags, tag] }));
      void syncDoc('tags', tag.id, tag);
      return tag;
    },
    [activeHouseholdId, setSnapshot, syncDoc]
  );

  const deleteTag = useCallback(
    (tagId: string) => {
      const now = new Date().toISOString();
      const affectedTaskIds = snapshotRef.current.tasks
        .filter((t) => t.tagIds.includes(tagId))
        .map((t) => t.id);
      const affectedNoteIds = snapshotRef.current.notes
        .filter((n) => n.tagIds.includes(tagId))
        .map((n) => n.id);

      setSnapshot((prev) => ({
        ...prev,
        tags: prev.tags.filter((t) => t.id !== tagId),
        tasks: prev.tasks.map((t) =>
          t.tagIds.includes(tagId)
            ? {
                ...t,
                tagIds: t.tagIds.filter((id) => id !== tagId),
                updatedByUid: currentUserUid,
                updatedAt: now,
              }
            : t
        ),
        notes: prev.notes.map((n) =>
          n.tagIds.includes(tagId)
            ? {
                ...n,
                tagIds: n.tagIds.filter((id) => id !== tagId),
                updatedByUid: currentUserUid,
                updatedAt: now,
              }
            : n
        ),
      }));
      affectedTaskIds.forEach((id) =>
        void patchDoc('tasks', id, {
          tagIds: arrayRemove(tagId),
          updatedByUid: currentUserUid,
          updatedAt: now,
        })
      );
      affectedNoteIds.forEach((id) =>
        void patchDoc('notes', id, {
          tagIds: arrayRemove(tagId),
          updatedByUid: currentUserUid,
          updatedAt: now,
        })
      );
      void removeDoc('tags', tagId);
    },
    [currentUserUid, snapshotRef, setSnapshot, patchDoc, removeDoc]
  );

  const importTickTickBackup = useCallback(
    async (preview: TickTickImportPreview) => {
      const built = buildTickTickImportRecords({
        preview,
        existingLists: snapshotRef.current.lists,
        existingTags: snapshotRef.current.tags,
        activeHouseholdId,
        currentUserUid,
        fallbackListId: visibleLists[0]?.id || 'list-household',
        nowIso: new Date().toISOString(),
      });

      const newTaskIds = new Set(built.newTasks.map((t) => t.id));
      const newNoteIds = new Set(built.newNotes.map((n) => n.id));

      setSnapshot((prev) => ({
        ...prev,
        lists: [...prev.lists, ...built.newLists],
        tags: [...prev.tags, ...built.newTags],
        tasks: [...built.newTasks, ...prev.tasks.filter((t) => !newTaskIds.has(t.id))],
        notes: [...built.newNotes, ...prev.notes.filter((n) => !newNoteIds.has(n.id))],
      }));

      if (isLiveFirebase) {
        const db = getFirebaseDb();
        if (db) {
          const writes: Array<{ col: string; id: string; data: Record<string, unknown> }> = [
            ...built.newLists.map((l) => ({ col: 'lists', id: l.id, data: l as unknown as Record<string, unknown> })),
            ...built.newTags.map((t) => ({ col: 'tags', id: t.id, data: t as unknown as Record<string, unknown> })),
            ...built.newTasks.map((t) => ({ col: 'tasks', id: t.id, data: t as unknown as Record<string, unknown> })),
            ...built.newNotes.map((n) => ({ col: 'notes', id: n.id, data: n as unknown as Record<string, unknown> })),
          ];
          const CHUNK_SIZE = 450;
          for (let i = 0; i < writes.length; i += CHUNK_SIZE) {
            const batch = writeBatch(db);
            for (const item of writes.slice(i, i + CHUNK_SIZE)) {
              batch.set(doc(db, item.col, item.id), stripUndefined(item.data), { merge: true });
            }
            await batch.commit();
          }
        }
      }

      pushToast(
        `Imported ${built.newTasks.length} tasks, ${built.newNotes.length} notes, and ${built.newLists.length} new lists from ${preview.detectedSource || 'CSV'}!`
      );

      return built.stats;
    },
    [activeHouseholdId, currentUserUid, visibleLists, isLiveFirebase, snapshotRef, setSnapshot, pushToast]
  );

  return {
    createNote,
    updateNote,
    deleteNote,
    toggleNoteChecklistItem,
    convertNoteToTask,
    createList,
    updateList,
    deleteList,
    createNoteList,
    updateNoteList,
    deleteNoteList,
    createTag,
    deleteTag,
    importTickTickBackup,
  };
}
