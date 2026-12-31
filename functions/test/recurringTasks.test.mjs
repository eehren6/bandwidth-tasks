import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNextRecurringTaskDoc,
  buildRecurringOccurrenceId,
  canSafelyDeleteSpawnedOccurrence,
  getNextOccurrenceDate,
  shiftRemindersForNextOccurrence,
  withAnchorDay,
} from '../lib/recurringTasks.js';

test('getNextOccurrenceDate preserves fixed month-end anchorDay and clamps Feb/30-day months', () => {
  const rule = withAnchorDay({ mode: 'fixed', interval: 1, unit: 'months' }, '2026-01-31');
  assert.equal(rule.anchorDay, 31);
  assert.equal(getNextOccurrenceDate('2026-01-31', '2026-01-31', rule), '2026-02-28');
  assert.equal(getNextOccurrenceDate('2026-02-28', '2026-02-28', rule), '2026-03-31');
});

test('getNextOccurrenceDate advances from completedDate for after_completion without anchorDay', () => {
  const rule = withAnchorDay({ mode: 'after_completion', interval: 1, unit: 'months' }, '2026-01-31');
  assert.equal(rule.anchorDay, undefined);
  assert.equal(getNextOccurrenceDate('2026-01-31', '2026-02-05', rule), '2026-03-05');
});

test('buildNextRecurringTaskDoc preserves original ownerId and accepted assignmentStatus (N2 Option A)', () => {
  const completed = {
    id: 'task-1',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'alice',
    assigneeId: 'bob',
    assignmentStatus: 'accepted',
    assignedByUid: 'alice',
    title: 'Take out trash',
    status: 'done',
    scheduledDate: '2026-11-30',
    recurrence: { mode: 'fixed', interval: 1, unit: 'weeks', weekdays: [1, 4] },
    recurrenceSeriesId: 'series-trash',
    subtasks: [{ id: 'st-1', title: 'Recycling', done: true }],
    reminders: [
      { id: 'rem-123456', triggerAt: '2026-11-30T15:00:00.000Z', targetUid: 'bob', sent: true },
    ],
    completedAt: '2026-11-30T18:00:00.000Z',
    googleCalendarEventId: 'b1234',
  };

  const built = buildNextRecurringTaskDoc(completed, '2026-11-30', '2026-11-30T18:00:01.000Z');
  assert.ok(built);
  assert.equal(built.occurrenceId, buildRecurringOccurrenceId('series-trash', '2026-12-03'));
  assert.equal(built.nextDoc.ownerId, 'alice');
  assert.equal(built.nextDoc.assigneeId, 'bob');
  assert.equal(built.nextDoc.assignmentStatus, 'accepted');
  assert.equal(built.nextDoc.status, 'todo');
  assert.equal(built.nextDoc.scheduledDate, '2026-12-03');
  assert.equal(built.nextDoc.googleCalendarEventId, null);
  assert.equal(built.nextDoc.subtasks[0].done, false);
  assert.equal(built.nextDoc.reminders[0].sent, false);
  assert.equal(built.nextDoc.reminders[0].triggerAt, '2026-12-03T15:00:00.000Z');
});

test('shiftRemindersForNextOccurrence shifts timestamps by day delta and resets sent', () => {
  const shifted = shiftRemindersForNextOccurrence(
    [{ id: 'rem-abcdef', triggerAt: '2026-11-30T09:00:00.000Z', targetUid: 'u1', sent: true }],
    '2026-11-30',
    '2026-12-07'
  );
  assert.equal(shifted.length, 1);
  assert.equal(shifted[0].triggerAt, '2026-12-07T09:00:00.000Z');
  assert.equal(shifted[0].sent, false);
});

test('buildNextRecurringTaskDoc spawns pending for unaccepted cross-member tasks and accepted for self-assigned tasks (H2)', () => {
  const crossMemberPending = {
    id: 'task-pending',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'alice',
    assigneeId: 'bob',
    assignmentStatus: 'pending',
    assignedByUid: 'alice',
    title: 'Weekly report',
    status: 'done',
    scheduledDate: '2026-12-01',
    recurrence: { mode: 'fixed', interval: 1, unit: 'weeks' },
    recurrenceSeriesId: 'series-report',
  };
  const builtCross = buildNextRecurringTaskDoc(
    crossMemberPending,
    '2026-12-01',
    '2026-12-01T12:00:00.000Z'
  );
  assert.ok(builtCross);
  assert.equal(builtCross.nextDoc.assignmentStatus, 'pending');

  const selfAssigned = {
    ...crossMemberPending,
    id: 'task-self',
    assigneeId: 'alice',
    assignmentStatus: undefined,
  };
  const builtSelf = buildNextRecurringTaskDoc(
    selfAssigned,
    '2026-12-01',
    '2026-12-01T12:00:00.000Z'
  );
  assert.ok(builtSelf);
  assert.equal(builtSelf.nextDoc.assignmentStatus, 'accepted');

  // Legacy cross-member task with no assignmentStatus spawns as pending (H2)
  const crossMemberLegacy = {
    ...crossMemberPending,
    id: 'task-cross-legacy',
    assignmentStatus: undefined,
  };
  const builtCrossLegacy = buildNextRecurringTaskDoc(
    crossMemberLegacy,
    '2026-12-01',
    '2026-12-01T12:00:00.000Z'
  );
  assert.ok(builtCrossLegacy);
  assert.equal(builtCrossLegacy.nextDoc.assignmentStatus, 'pending');
  assert.equal(builtCrossLegacy.nextDoc.updatedByUid, 'system');
});

test('canSafelyDeleteSpawnedOccurrence verifies householdId, ownerId, seriesId, status, and untouched timestamps (M2)', () => {
  const reopened = { householdId: 'hh-1', ownerId: 'alice' };
  const validSpawned = {
    householdId: 'hh-1',
    ownerId: 'alice',
    recurrenceSeriesId: 'series-1',
    status: 'todo',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };

  assert.equal(canSafelyDeleteSpawnedOccurrence(reopened, validSpawned, 'series-1'), true);
  // Cross-household collision denied
  assert.equal(
    canSafelyDeleteSpawnedOccurrence(reopened, { ...validSpawned, householdId: 'hh-2' }, 'series-1'),
    false
  );
  // Different owner denied
  assert.equal(
    canSafelyDeleteSpawnedOccurrence(reopened, { ...validSpawned, ownerId: 'bob' }, 'series-1'),
    false
  );
  // Different series denied
  assert.equal(
    canSafelyDeleteSpawnedOccurrence(
      reopened,
      { ...validSpawned, recurrenceSeriesId: 'series-other' },
      'series-1'
    ),
    false
  );
  // Edited occurrence denied
  assert.equal(
    canSafelyDeleteSpawnedOccurrence(
      reopened,
      { ...validSpawned, updatedAt: '2026-12-01T10:05:00.000Z' },
      'series-1'
    ),
    false
  );
  // Completed occurrence denied
  assert.equal(
    canSafelyDeleteSpawnedOccurrence(reopened, { ...validSpawned, status: 'done' }, 'series-1'),
    false
  );
});
