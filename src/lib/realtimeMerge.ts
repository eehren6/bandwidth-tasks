import { Note, NoteChecklistItem, Subtask, Task } from '../types/models';

export type ConflictResolutionStrategy = 'keep_mine' | 'use_theirs' | 'keep_both';

export interface FieldConflict {
  field: string;
  label: string;
  localValue: unknown;
  remoteValue: unknown;
  /** True for free-text fields where "Keep both" can append remote text below local text */
  canAppendBoth: boolean;
}

export interface KeyedItemsMergeResult<T> {
  merged: T[];
  hasConflict: boolean;
  /** IDs of items added or toggled/changed by the remote update (for subtle UI highlight) */
  remotelyChangedIds: string[];
  /** True if any remote change was auto-merged into the list */
  hadRemoteChanges: boolean;
}

export interface ThreeWayMergeResult<T> {
  merged: T;
  conflicts: FieldConflict[];
  autoMergedFields: string[];
  remotelyChangedItemIds: string[];
}

function stableEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (typeof a !== typeof b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Strips server-managed `sent` flags from task reminders so background reminder
 * dispatchers marking `sent: true` never trigger spurious conflict banners (D5).
 */
export function normalizeRemindersForDiff(
  reminders: Task['reminders'] | undefined
): Array<{ id: string; triggerAt: string; targetUid: string; note?: string }> {
  return (reminders || []).map((r) => ({
    id: r.id,
    triggerAt: r.triggerAt,
    targetUid: r.targetUid,
    ...(r.note !== undefined ? { note: r.note } : {}),
  }));
}

/**
 * Preserves server-written `sent: true` flags from `remote` on matching reminder IDs
 * without overwriting user edits.
 */
export function preserveRemoteSentFlags(
  target: Task['reminders'],
  remote: Task['reminders']
): Task['reminders'] {
  if (!remote || remote.length === 0) return target;
  const sentIds = new Set(remote.filter((r) => r.sent).map((r) => r.id));
  if (sentIds.size === 0) return target;
  let changed = false;
  const next = target.map((r) => {
    if (sentIds.has(r.id) && !r.sent) {
      changed = true;
      return { ...r, sent: true };
    }
    return r;
  });
  return changed ? next : target;
}

/**
 * Content-based remote change check for tasks (D5), replacing the `updatedByUid === me`
 * echo-skip. Ignores server-managed reminder `sent` flag transitions.
 */
export function hasRemoteTaskContentChange(
  base: TaskEditableFields,
  remote: TaskEditableFields
): boolean {
  const normBase = { ...base, reminders: normalizeRemindersForDiff(base.reminders) };
  const normRemote = { ...remote, reminders: normalizeRemindersForDiff(remote.reminders) };
  return !stableEqual(normBase, normRemote);
}

/**
 * Content-based remote change check for notes (D5), replacing the `updatedByUid === me`
 * echo-skip.
 */
export function hasRemoteNoteContentChange(
  base: NoteEditableFields,
  remote: NoteEditableFields
): boolean {
  return !stableEqual(base, remote);
}

/**
 * Returns the distinct participant UIDs for a shared Note.
 * A private note has no shared participants. A non-private note is considered
 * actively shared between users when `assignedUserIds` includes at least one
 * other member besides the owner (or >= 2 assigned users).
 */
export function getSharedNoteParticipantUids(note: Pick<Note, 'isPrivate' | 'ownerId' | 'assignedUserIds'>): string[] {
  if (note.isPrivate) return [];
  const assigned = Array.isArray(note.assignedUserIds)
    ? note.assignedUserIds.filter((uid): uid is string => typeof uid === 'string' && uid.length > 0)
    : [];
  if (assigned.length === 0) return [];
  const participants = new Set<string>(assigned);
  if (note.ownerId) participants.add(note.ownerId);
  return participants.size >= 2 ? Array.from(participants) : [];
}

/**
 * Returns the distinct participant UIDs for a shared Task.
 * A private task has no shared participants. A non-private task is shared
 * when >= 2 distinct users participate across owner, assignee, shared assignees, or watchers.
 */
export function getSharedTaskParticipantUids(
  task: Pick<Task, 'isPrivate' | 'ownerId' | 'assigneeId' | 'sharedAssigneeIds' | 'watcherUids'>
): string[] {
  if (task.isPrivate) return [];
  const participants = new Set<string>();
  if (task.ownerId) participants.add(task.ownerId);
  if (task.assigneeId) participants.add(task.assigneeId);
  if (Array.isArray(task.sharedAssigneeIds)) {
    for (const uid of task.sharedAssigneeIds) {
      if (typeof uid === 'string' && uid.length > 0) participants.add(uid);
    }
  }
  if (Array.isArray(task.watcherUids)) {
    for (const uid of task.watcherUids) {
      if (typeof uid === 'string' && uid.length > 0) participants.add(uid);
    }
  }
  return participants.size >= 2 ? Array.from(participants) : [];
}

/**
 * Given a shared item's participant UIDs and the actor who made the edit,
 * returns the UIDs of the *other* participants who should be notified.
 */
export function getSharedUpdateRecipients(
  participantUids: string[],
  actorUid: string | null | undefined
): string[] {
  if (participantUids.length < 2) return [];
  return participantUids.filter((uid) => uid && uid !== actorUid);
}

/**
 * 3-way merge for keyed checklist/subtask arrays (by item `id`).
 * - Disjoint toggles, additions, and deletions merge cleanly with zero conflicts.
 * - Conflicts only occur if both users edit the *same* item's text to different values,
 *   or one user deletes an item while the other modifies it.
 */
export function mergeKeyedItems3Way<T extends { id: string; done: boolean }>(
  base: T[],
  local: T[],
  remote: T[],
  textKey: keyof T
): KeyedItemsMergeResult<T> {
  const baseMap = new Map(base.map((item) => [item.id, item]));
  const localMap = new Map(local.map((item) => [item.id, item]));
  const remoteMap = new Map(remote.map((item) => [item.id, item]));

  const merged: T[] = [];
  const seen = new Set<string>();
  const remotelyChangedIds: string[] = [];
  let hasConflict = false;
  let hadRemoteChanges = false;

  // Determine preferred order: if local reordered existing items while remote did not,
  // follow local order; otherwise follow remote order so remote reorders flow in cleanly.
  const baseIds = base.map((i) => i.id);
  const localExistingOrder = local.filter((i) => baseMap.has(i.id)).map((i) => i.id);
  const remoteExistingOrder = remote.filter((i) => baseMap.has(i.id)).map((i) => i.id);
  const localReordered = !stableEqual(
    localExistingOrder,
    baseIds.filter((id) => localMap.has(id))
  );
  const remoteReordered = !stableEqual(
    remoteExistingOrder,
    baseIds.filter((id) => remoteMap.has(id))
  );

  const primaryOrder = localReordered && !remoteReordered ? local : remote;
  const secondaryOrder = localReordered && !remoteReordered ? remote : local;

  const orderedIds: string[] = [];
  for (const item of primaryOrder) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }
  for (const item of secondaryOrder) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      orderedIds.push(item.id);
    }
  }

  for (const id of orderedIds) {
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const r = remoteMap.get(id);

    if (!b) {
      // Newly added item
      if (l && r) {
        if (stableEqual(l, r)) {
          merged.push(l);
        } else {
          hasConflict = true;
          merged.push(l);
        }
      } else if (r) {
        merged.push(r);
        remotelyChangedIds.push(id);
        hadRemoteChanges = true;
      } else if (l) {
        merged.push(l);
      }
      continue;
    }

    // Existed in base
    if (!l && !r) {
      // Both deleted
      continue;
    }
    if (!l && r) {
      // Deleted locally
      if (stableEqual(b, r)) {
        // Remote didn't touch it -> respect local delete
        continue;
      }
      // Remote modified an item we deleted -> conflict, keep remote so data isn't silently lost
      hasConflict = true;
      merged.push(r);
      remotelyChangedIds.push(id);
      hadRemoteChanges = true;
      continue;
    }
    if (l && !r) {
      // Deleted remotely
      if (stableEqual(b, l)) {
        // Local didn't touch it -> accept remote delete
        hadRemoteChanges = true;
        continue;
      }
      // Local modified an item remote deleted -> conflict, keep local
      hasConflict = true;
      merged.push(l);
      continue;
    }

    // Exists in base, local, and remote
    const localItem = l!;
    const remoteItem = r!;
    const localTextChanged = localItem[textKey] !== b[textKey];
    const remoteTextChanged = remoteItem[textKey] !== b[textKey];
    const localDoneChanged = localItem.done !== b.done;
    const remoteDoneChanged = remoteItem.done !== b.done;

    let nextDone = b.done;
    if (localDoneChanged && !remoteDoneChanged) {
      nextDone = localItem.done;
    } else if (!localDoneChanged && remoteDoneChanged) {
      nextDone = remoteItem.done;
      remotelyChangedIds.push(id);
      hadRemoteChanges = true;
    } else if (localDoneChanged && remoteDoneChanged) {
      nextDone = localItem.done;
    }

    let nextText = b[textKey];
    if (localTextChanged && !remoteTextChanged) {
      nextText = localItem[textKey];
    } else if (!localTextChanged && remoteTextChanged) {
      nextText = remoteItem[textKey];
      if (!remotelyChangedIds.includes(id)) remotelyChangedIds.push(id);
      hadRemoteChanges = true;
    } else if (localTextChanged && remoteTextChanged) {
      if (localItem[textKey] === remoteItem[textKey]) {
        nextText = localItem[textKey];
      } else {
        hasConflict = true;
        nextText = localItem[textKey];
      }
    }

    merged.push({
      ...localItem,
      done: nextDone,
      [textKey]: nextText,
    });
  }

  if (remoteReordered && !localReordered && !stableEqual(merged, local)) {
    hadRemoteChanges = true;
  }

  return {
    merged,
    hasConflict,
    remotelyChangedIds,
    hadRemoteChanges,
  };
}

export interface NoteEditableFields {
  title: string;
  content: string;
  noteListId: string | null;
  color: string | null;
  pinned: boolean;
  isPrivate: boolean;
  assignedUserIds: string[];
  tagIds: string[];
  checklist: NoteChecklistItem[];
  attachments: Note['attachments'];
  customFields: Note['customFields'];
}

export function extractNoteEditableFields(note: Note): NoteEditableFields {
  return {
    title: note.title,
    content: note.content,
    noteListId: note.noteListId ?? null,
    color: note.color ?? null,
    pinned: Boolean(note.pinned),
    isPrivate: Boolean(note.isPrivate),
    assignedUserIds: note.assignedUserIds || [],
    tagIds: note.tagIds || [],
    checklist: note.checklist || [],
    attachments: note.attachments || [],
    customFields: note.customFields || [],
  };
}

const NOTE_FIELD_META: Array<{
  key: Exclude<keyof NoteEditableFields, 'checklist'>;
  label: string;
  canAppendBoth: boolean;
}> = [
  { key: 'title', label: 'Title', canAppendBoth: false },
  { key: 'content', label: 'Note body', canAppendBoth: true },
  { key: 'noteListId', label: 'Note list', canAppendBoth: false },
  { key: 'color', label: 'Color', canAppendBoth: false },
  { key: 'pinned', label: 'Pinned', canAppendBoth: false },
  { key: 'isPrivate', label: 'Privacy', canAppendBoth: false },
  { key: 'assignedUserIds', label: 'Assigned members', canAppendBoth: false },
  { key: 'tagIds', label: 'Tags', canAppendBoth: false },
  { key: 'attachments', label: 'Attachments', canAppendBoth: false },
  { key: 'customFields', label: 'Custom fields', canAppendBoth: false },
];

export function mergeNote3Way(
  base: NoteEditableFields,
  local: NoteEditableFields,
  remote: NoteEditableFields
): ThreeWayMergeResult<NoteEditableFields> {
  const merged: NoteEditableFields = { ...local };
  const conflicts: FieldConflict[] = [];
  const autoMergedFields: string[] = [];

  for (const { key, label, canAppendBoth } of NOTE_FIELD_META) {
    const b = base[key];
    const l = local[key];
    const r = remote[key];
    const localChanged = !stableEqual(b, l);
    const remoteChanged = !stableEqual(b, r);

    if (!remoteChanged) continue;
    if (!localChanged) {
      (merged as unknown as Record<string, unknown>)[key] = r;
      autoMergedFields.push(key);
    } else if (!stableEqual(l, r)) {
      conflicts.push({
        field: key,
        label,
        localValue: l,
        remoteValue: r,
        canAppendBoth,
      });
    }
  }

  const checklistResult = mergeKeyedItems3Way<NoteChecklistItem>(
    base.checklist,
    local.checklist,
    remote.checklist,
    'text'
  );
  merged.checklist = checklistResult.merged;
  if (checklistResult.hadRemoteChanges) {
    autoMergedFields.push('checklist');
  }
  if (checklistResult.hasConflict) {
    conflicts.push({
      field: 'checklist',
      label: 'Checklist items',
      localValue: local.checklist,
      remoteValue: remote.checklist,
      canAppendBoth: false,
    });
  }

  return {
    merged,
    conflicts,
    autoMergedFields,
    remotelyChangedItemIds: checklistResult.remotelyChangedIds,
  };
}

export interface TaskEditableFields {
  title: string;
  notes: string;
  listId: string;
  isPrivate: boolean;
  assigneeId: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  isSomeday: boolean;
  durationMinutes: number | null;
  complexity: Task['complexity'];
  priority: NonNullable<Task['priority']>;
  bandwidthOverridePct: number | null;
  tagIds: string[];
  subtasks: Subtask[];
  attachments: NonNullable<Task['attachments']>;
  reminders: Task['reminders'];
  recurrence: Task['recurrence'];
}

export function extractTaskEditableFields(task: Task): TaskEditableFields {
  return {
    title: task.title,
    notes: task.notes || '',
    listId: task.listId,
    isPrivate: Boolean(task.isPrivate),
    assigneeId: task.assigneeId,
    scheduledDate: task.scheduledDate ?? null,
    scheduledTime: task.scheduledTime ?? null,
    isSomeday: Boolean(task.isSomeday),
    durationMinutes: task.durationMinutes ?? null,
    complexity: task.complexity ?? null,
    priority: task.priority ?? 'none',
    bandwidthOverridePct: task.bandwidthOverridePct ?? null,
    tagIds: task.tagIds || [],
    subtasks: task.subtasks || [],
    attachments: task.attachments || [],
    reminders: task.reminders || [],
    recurrence: task.recurrence ?? null,
  };
}

const TASK_FIELD_META: Array<{
  key: Exclude<keyof TaskEditableFields, 'subtasks'>;
  label: string;
  canAppendBoth: boolean;
}> = [
  { key: 'title', label: 'Title', canAppendBoth: false },
  { key: 'notes', label: 'Notes', canAppendBoth: true },
  { key: 'listId', label: 'List', canAppendBoth: false },
  { key: 'isPrivate', label: 'Privacy', canAppendBoth: false },
  { key: 'assigneeId', label: 'Assignee', canAppendBoth: false },
  { key: 'scheduledDate', label: 'Scheduled date', canAppendBoth: false },
  { key: 'scheduledTime', label: 'Scheduled time', canAppendBoth: false },
  { key: 'isSomeday', label: 'Someday', canAppendBoth: false },
  { key: 'durationMinutes', label: 'Duration', canAppendBoth: false },
  { key: 'complexity', label: 'Complexity', canAppendBoth: false },
  { key: 'priority', label: 'Priority', canAppendBoth: false },
  { key: 'bandwidthOverridePct', label: 'Bandwidth override', canAppendBoth: false },
  { key: 'tagIds', label: 'Tags', canAppendBoth: false },
  { key: 'attachments', label: 'Attachments', canAppendBoth: false },
  { key: 'reminders', label: 'Reminders', canAppendBoth: false },
  { key: 'recurrence', label: 'Recurrence', canAppendBoth: false },
];

export function mergeTask3Way(
  base: TaskEditableFields,
  local: TaskEditableFields,
  remote: TaskEditableFields
): ThreeWayMergeResult<TaskEditableFields> {
  const merged: TaskEditableFields = { ...local };
  const conflicts: FieldConflict[] = [];
  const autoMergedFields: string[] = [];

  for (const { key, label, canAppendBoth } of TASK_FIELD_META) {
    if (key === 'reminders') {
      const bNorm = normalizeRemindersForDiff(base.reminders);
      const lNorm = normalizeRemindersForDiff(local.reminders);
      const rNorm = normalizeRemindersForDiff(remote.reminders);
      const localChanged = !stableEqual(bNorm, lNorm);
      const remoteChanged = !stableEqual(bNorm, rNorm);

      if (!remoteChanged) {
        // Silently preserve server-marked `sent: true` flags without flagging a change or conflict
        merged.reminders = preserveRemoteSentFlags(local.reminders, remote.reminders);
        continue;
      }
      if (!localChanged) {
        merged.reminders = remote.reminders;
        autoMergedFields.push('reminders');
      } else if (!stableEqual(lNorm, rNorm)) {
        merged.reminders = preserveRemoteSentFlags(local.reminders, remote.reminders);
        conflicts.push({
          field: 'reminders',
          label,
          localValue: local.reminders,
          remoteValue: remote.reminders,
          canAppendBoth,
        });
      } else {
        merged.reminders = preserveRemoteSentFlags(local.reminders, remote.reminders);
      }
      continue;
    }

    const b = base[key];
    const l = local[key];
    const r = remote[key];
    const localChanged = !stableEqual(b, l);
    const remoteChanged = !stableEqual(b, r);

    if (!remoteChanged) continue;
    if (!localChanged) {
      (merged as unknown as Record<string, unknown>)[key] = r;
      autoMergedFields.push(key);
    } else if (!stableEqual(l, r)) {
      conflicts.push({
        field: key,
        label,
        localValue: l,
        remoteValue: r,
        canAppendBoth,
      });
    }
  }

  const subtasksResult = mergeKeyedItems3Way<Subtask>(
    base.subtasks,
    local.subtasks,
    remote.subtasks,
    'title'
  );
  merged.subtasks = subtasksResult.merged;
  if (subtasksResult.hadRemoteChanges) {
    autoMergedFields.push('subtasks');
  }
  if (subtasksResult.hasConflict) {
    conflicts.push({
      field: 'subtasks',
      label: 'Subtasks',
      localValue: local.subtasks,
      remoteValue: remote.subtasks,
      canAppendBoth: false,
    });
  }

  return {
    merged,
    conflicts,
    autoMergedFields,
    remotelyChangedItemIds: subtasksResult.remotelyChangedIds,
  };
}

/**
 * Applies the user's chosen resolution strategy to a 3-way merge result.
 * - `keep_mine`: keeps all local conflicting fields (while preserving non-conflicting auto-merges)
 * - `use_theirs`: replaces conflicting fields with the remote values
 * - `keep_both`: for appendable text fields (`content` / `notes`), appends remote text below local text;
 *   for non-appendable fields, keeps local value.
 */
export function resolveConflicts<T extends object>(
  mergeResult: ThreeWayMergeResult<T>,
  strategy: ConflictResolutionStrategy,
  remoteEditorName = 'Teammate'
): T {
  const next: Record<string, unknown> = { ...(mergeResult.merged as Record<string, unknown>) };
  if (strategy === 'keep_mine') {
    return next as T;
  }

  for (const conflict of mergeResult.conflicts) {
    if (strategy === 'use_theirs') {
      next[conflict.field] = conflict.remoteValue;
    } else if (strategy === 'keep_both') {
      if (
        conflict.canAppendBoth &&
        typeof conflict.localValue === 'string' &&
        typeof conflict.remoteValue === 'string'
      ) {
        const localTrimmed = conflict.localValue.trim();
        const remoteTrimmed = conflict.remoteValue.trim();
        if (!localTrimmed) {
          next[conflict.field] = remoteTrimmed;
        } else if (!remoteTrimmed || localTrimmed === remoteTrimmed) {
          next[conflict.field] = localTrimmed;
        } else {
          next[conflict.field] = `${localTrimmed}\n\n--- ${remoteEditorName}'s update ---\n${remoteTrimmed}`;
        }
      }
    }
  }

  return next as T;
}
