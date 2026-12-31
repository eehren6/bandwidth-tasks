import { NoteAttachment } from '../types/models';

export interface AttachmentHolder {
  id: string;
  attachments?: NoteAttachment[];
}

/**
 * Computes which Firebase Storage paths can be safely deleted when committing
 * an edited task or note.
 *
 * Instead of blindly flushing a `pendingDeletions` list (which can destroy an
 * image that survived a "Use Theirs" or "Keep Both" conflict resolution), we
 * diff the union of all candidate paths (`initialAttachments`, `baseAttachments`,
 * and `unsavedUploads`) against `finalCommittedAttachments`, and then verify
 * that no other task or note in the workspace still references each path.
 */
export function computeStoragePathsToDeleteOnCommit(params: {
  initialAttachments: NoteAttachment[];
  baseAttachments?: NoteAttachment[];
  unsavedUploads: string[];
  finalCommittedAttachments: NoteAttachment[];
  otherTasks: AttachmentHolder[];
  otherNotes: AttachmentHolder[];
}): string[] {
  const committedPaths = new Set<string>();
  for (const att of params.finalCommittedAttachments) {
    if (att.storagePath) committedPaths.add(att.storagePath);
  }

  const candidatePaths = new Set<string>();
  for (const att of params.initialAttachments) {
    if (att.storagePath) candidatePaths.add(att.storagePath);
  }
  if (params.baseAttachments) {
    for (const att of params.baseAttachments) {
      if (att.storagePath) candidatePaths.add(att.storagePath);
    }
  }
  for (const path of params.unsavedUploads) {
    if (path) candidatePaths.add(path);
  }

  const toDelete: string[] = [];
  for (const path of candidatePaths) {
    if (committedPaths.has(path)) continue;

    const stillReferencedByTask = params.otherTasks.some((t) =>
      (t.attachments || []).some((a) => a.storagePath === path)
    );
    if (stillReferencedByTask) continue;

    const stillReferencedByNote = params.otherNotes.some((n) =>
      (n.attachments || []).some((a) => a.storagePath === path)
    );
    if (stillReferencedByNote) continue;

    toDelete.push(path);
  }

  return toDelete;
}

/**
 * Computes Firebase Storage paths from deleted tasks/notes that are no longer
 * referenced by any remaining task or note in the workspace.
 */
export function collectUnreferencedStoragePaths(params: {
  deletedItems: AttachmentHolder[];
  remainingTasks: AttachmentHolder[];
  remainingNotes: AttachmentHolder[];
}): string[] {
  const candidatePaths = new Set<string>();
  for (const item of params.deletedItems) {
    for (const att of item.attachments || []) {
      if (att.storagePath) candidatePaths.add(att.storagePath);
    }
  }
  if (candidatePaths.size === 0) return [];

  const referenced = new Set<string>();
  for (const t of params.remainingTasks) {
    for (const att of t.attachments || []) {
      if (att.storagePath) referenced.add(att.storagePath);
    }
  }
  for (const n of params.remainingNotes) {
    for (const att of n.attachments || []) {
      if (att.storagePath) referenced.add(att.storagePath);
    }
  }

  const unreferenced: string[] = [];
  for (const path of candidatePaths) {
    if (!referenced.has(path)) unreferenced.push(path);
  }
  return unreferenced;
}

/**
 * Schedules deferred Firebase Storage cleanup for deleted items after the Undo toast
 * window expires. Returns a cancel function to invoke if the user clicks Undo.
 */
export function scheduleDeferredAttachmentCleanup(params: {
  deletedItems: AttachmentHolder[];
  getRemainingState: () => { tasks: AttachmentHolder[]; notes: AttachmentHolder[] };
  deleteFromStorage: (storagePath: string) => void;
  delayMs?: number;
}): () => void {
  const hasAnyStoragePath = params.deletedItems.some((item) =>
    (item.attachments || []).some((att) => Boolean(att.storagePath))
  );
  if (!hasAnyStoragePath) return () => {};

  const timer = setTimeout(() => {
    const { tasks, notes } = params.getRemainingState();
    const unreferenced = collectUnreferencedStoragePaths({
      deletedItems: params.deletedItems,
      remainingTasks: tasks,
      remainingNotes: notes,
    });
    unreferenced.forEach((p) => params.deleteFromStorage(p));
  }, params.delayMs ?? 5500);

  return () => {
    clearTimeout(timer);
  };
}
