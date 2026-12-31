import { describe, expect, it } from 'vitest';
import {
  extractNoteEditableFields,
  extractTaskEditableFields,
  getSharedNoteParticipantUids,
  getSharedTaskParticipantUids,
  getSharedUpdateRecipients,
  hasRemoteNoteContentChange,
  hasRemoteTaskContentChange,
  mergeKeyedItems3Way,
  mergeNote3Way,
  mergeTask3Way,
  resolveConflicts,
} from './realtimeMerge';
import { Note, NoteChecklistItem, Task } from '../types/models';

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'note-1',
    householdId: 'hh-1',
    ownerId: 'u-alex',
    noteListId: 'nlist-1',
    assignedUserIds: ['u-alex', 'u-sam'],
    isPrivate: false,
    pinned: false,
    title: 'Groceries',
    content: 'Costco run',
    color: null,
    tagIds: ['tag-1'],
    checklist: [
      { id: 'c1', text: 'Milk', done: false },
      { id: 'c2', text: 'Bread', done: false },
    ],
    attachments: [],
    customFields: [],
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'u-alex',
    assigneeId: 'u-sam',
    title: 'Weekend Trip Prep',
    notes: 'Pack tent',
    attachments: [],
    tagIds: [],
    subtasks: [
      { id: 's1', title: 'Tent', done: false },
      { id: 's2', title: 'Cooler', done: false },
    ],
    status: 'todo',
    scheduledDate: '2026-12-19',
    scheduledTime: null,
    isSomeday: false,
    durationMinutes: 30,
    complexity: 'medium',
    priority: 'none',
    bandwidthOverridePct: null,
    actualBandwidthPct: null,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: null,
    gmailSource: null,
    completedAt: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    ...overrides,
  };
}

describe('shared participant & recipient helpers', () => {
  it('excludes private notes even if assignedUserIds has multiple users', () => {
    expect(
      getSharedNoteParticipantUids({
        isPrivate: true,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex', 'u-sam'],
      })
    ).toEqual([]);
  });

  it('requires >= 2 distinct participants for shared notes and excludes actor', () => {
    expect(
      getSharedNoteParticipantUids({
        isPrivate: false,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex'],
      })
    ).toEqual([]);

    const participants = getSharedNoteParticipantUids({
      isPrivate: false,
      ownerId: 'u-alex',
      assignedUserIds: ['u-sam'],
    });
    expect(participants.sort()).toEqual(['u-alex', 'u-sam']);
    expect(getSharedUpdateRecipients(participants, 'u-alex')).toEqual(['u-sam']);
    expect(getSharedUpdateRecipients(participants, 'u-sam')).toEqual(['u-alex']);
  });

  it('collects shared task participants across owner, assignee, sharedAssigneeIds, and watchers', () => {
    const participants = getSharedTaskParticipantUids({
      isPrivate: false,
      ownerId: 'u-alex',
      assigneeId: 'u-sam',
      sharedAssigneeIds: ['u-jamie'],
      watcherUids: ['u-alex'],
    });
    expect(participants.sort()).toEqual(['u-alex', 'u-jamie', 'u-sam']);
    expect(getSharedUpdateRecipients(participants, 'u-sam').sort()).toEqual(['u-alex', 'u-jamie']);
  });

  it('returns empty for solo tasks', () => {
    expect(
      getSharedTaskParticipantUids({
        isPrivate: false,
        ownerId: 'u-alex',
        assigneeId: 'u-alex',
      })
    ).toEqual([]);
  });
});

describe('mergeKeyedItems3Way (grocery list live sync)', () => {
  it('auto-merges disjoint checkbox toggles and concurrent additions with zero conflicts', () => {
    const base: NoteChecklistItem[] = [
      { id: 'c1', text: 'Milk', done: false },
      { id: 'c2', text: 'Bread', done: false },
    ];
    // Alex checks off Milk and adds Apples
    const local: NoteChecklistItem[] = [
      { id: 'c1', text: 'Milk', done: true },
      { id: 'c2', text: 'Bread', done: false },
      { id: 'c3', text: 'Apples', done: false },
    ];
    // Sam checks off Bread and adds Eggs
    const remote: NoteChecklistItem[] = [
      { id: 'c1', text: 'Milk', done: false },
      { id: 'c2', text: 'Bread', done: true },
      { id: 'c4', text: 'Eggs', done: false },
    ];

    const res = mergeKeyedItems3Way(base, local, remote, 'text');
    expect(res.hasConflict).toBe(false);
    expect(res.hadRemoteChanges).toBe(true);
    expect(res.remotelyChangedIds.sort()).toEqual(['c2', 'c4']);
    expect(res.merged).toEqual([
      { id: 'c1', text: 'Milk', done: true },
      { id: 'c2', text: 'Bread', done: true },
      { id: 'c4', text: 'Eggs', done: false },
      { id: 'c3', text: 'Apples', done: false },
    ]);
  });

  it('respects remote delete when local did not touch the item', () => {
    const base: NoteChecklistItem[] = [
      { id: 'c1', text: 'Milk', done: false },
      { id: 'c2', text: 'Bread', done: false },
    ];
    const local = [...base];
    const remote = [{ id: 'c1', text: 'Milk', done: false }];

    const res = mergeKeyedItems3Way(base, local, remote, 'text');
    expect(res.hasConflict).toBe(false);
    expect(res.merged).toEqual([{ id: 'c1', text: 'Milk', done: false }]);
  });

  it('flags conflict when both users edit the same item text differently', () => {
    const base: NoteChecklistItem[] = [{ id: 'c1', text: 'Milk', done: false }];
    const local: NoteChecklistItem[] = [{ id: 'c1', text: 'Oat Milk', done: false }];
    const remote: NoteChecklistItem[] = [{ id: 'c1', text: 'Almond Milk', done: false }];

    const res = mergeKeyedItems3Way(base, local, remote, 'text');
    expect(res.hasConflict).toBe(true);
    expect(res.merged[0].text).toBe('Oat Milk'); // keeps local until resolved
  });

  it('flags conflict and preserves data when one user deletes an item the other modified', () => {
    const base: NoteChecklistItem[] = [{ id: 'c1', text: 'Milk', done: false }];
    const local: NoteChecklistItem[] = []; // deleted locally
    const remote: NoteChecklistItem[] = [{ id: 'c1', text: 'Whole Milk', done: true }];

    const res = mergeKeyedItems3Way(base, local, remote, 'text');
    expect(res.hasConflict).toBe(true);
    expect(res.merged).toEqual([{ id: 'c1', text: 'Whole Milk', done: true }]);
  });
});

describe('mergeNote3Way & resolveConflicts', () => {
  it('auto-merges disjoint field changes without conflicts', () => {
    const base = extractNoteEditableFields(makeNote());
    const local = { ...base, title: 'Sunday Groceries' };
    const remote = {
      ...base,
      checklist: [
        { id: 'c1', text: 'Milk', done: true },
        { id: 'c2', text: 'Bread', done: false },
      ],
    };

    const res = mergeNote3Way(base, local, remote);
    expect(res.conflicts).toEqual([]);
    expect(res.autoMergedFields).toEqual(['checklist']);
    expect(res.merged.title).toBe('Sunday Groceries');
    expect(res.merged.checklist[0].done).toBe(true);
  });

  it('detects conflict on same text field and supports keep_mine, use_theirs, and keep_both', () => {
    const base = extractNoteEditableFields(makeNote({ content: 'Costco run' }));
    const local = { ...base, content: 'Costco run + Trader Joes' };
    const remote = { ...base, content: 'Costco run — bring insulated bags' };

    const res = mergeNote3Way(base, local, remote);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0].field).toBe('content');
    expect(res.conflicts[0].canAppendBoth).toBe(true);

    const mine = resolveConflicts(res, 'keep_mine', 'Sam');
    expect(mine.content).toBe('Costco run + Trader Joes');

    const theirs = resolveConflicts(res, 'use_theirs', 'Sam');
    expect(theirs.content).toBe('Costco run — bring insulated bags');

    const both = resolveConflicts(res, 'keep_both', 'Sam');
    expect(both.content).toBe(
      "Costco run + Trader Joes\n\n--- Sam's update ---\nCostco run — bring insulated bags"
    );
  });
});

describe('mergeTask3Way', () => {
  it('auto-merges disjoint subtask toggles and task field updates', () => {
    const base = extractTaskEditableFields(makeTask());
    const local = {
      ...base,
      title: 'Camping Trip Prep',
      subtasks: [
        { id: 's1', title: 'Tent', done: true },
        { id: 's2', title: 'Cooler', done: false },
      ],
    };
    const remote = {
      ...base,
      notes: 'Pack tent + sleeping bags',
      subtasks: [
        { id: 's1', title: 'Tent', done: false },
        { id: 's2', title: 'Cooler', done: true },
      ],
    };

    const res = mergeTask3Way(base, local, remote);
    expect(res.conflicts).toEqual([]);
    expect(res.merged.title).toBe('Camping Trip Prep');
    expect(res.merged.notes).toBe('Pack tent + sleeping bags');
    expect(res.merged.subtasks).toEqual([
      { id: 's1', title: 'Tent', done: true },
      { id: 's2', title: 'Cooler', done: true },
    ]);
  });

  it('ignores server-managed reminder sent flag transitions while preserving sent: true (D5)', () => {
    const baseTask = makeTask({
      reminders: [
        { id: 'r1', triggerAt: '2026-12-30T09:00:00.000Z', targetUid: 'u-alex', sent: false },
      ],
    });
    const base = extractTaskEditableFields(baseTask);
    const remoteSentOnly = extractTaskEditableFields({
      ...baseTask,
      reminders: [
        { id: 'r1', triggerAt: '2026-12-30T09:00:00.000Z', targetUid: 'u-alex', sent: true },
      ],
    });

    // Server marking `sent: true` is not treated as a remote content change
    expect(hasRemoteTaskContentChange(base, remoteSentOnly)).toBe(false);

    // Even when the user also edited reminders locally, remote `sent: true` is preserved with no conflict
    const localWithSecondRem = {
      ...base,
      reminders: [
        ...base.reminders,
        { id: 'r2', triggerAt: '2026-12-30T14:00:00.000Z', targetUid: 'u-alex', sent: false },
      ],
    };
    const merged = mergeTask3Way(base, localWithSecondRem, remoteSentOnly);
    expect(merged.conflicts).toEqual([]);
    expect(merged.merged.reminders).toEqual([
      { id: 'r1', triggerAt: '2026-12-30T09:00:00.000Z', targetUid: 'u-alex', sent: true },
      { id: 'r2', triggerAt: '2026-12-30T14:00:00.000Z', targetUid: 'u-alex', sent: false },
    ]);
  });

  it('detects content changes for tasks and notes regardless of updatedByUid (D5)', () => {
    const baseTask = extractTaskEditableFields(makeTask());
    const changedTask = { ...baseTask, title: 'Edited on second device' };
    expect(hasRemoteTaskContentChange(baseTask, baseTask)).toBe(false);
    expect(hasRemoteTaskContentChange(baseTask, changedTask)).toBe(true);

    const baseNote = extractNoteEditableFields(makeNote());
    const changedNote = { ...baseNote, content: 'Edited on second device' };
    expect(hasRemoteNoteContentChange(baseNote, baseNote)).toBe(false);
    expect(hasRemoteNoteContentChange(baseNote, changedNote)).toBe(true);
  });
});
