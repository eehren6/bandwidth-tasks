import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNextRecurringTaskDoc,
  buildRecurringOccurrenceId,
  canSafelyDeleteSpawnedOccurrence,
  getNextOccurrenceDate,
  planServerRecurringRollover,
  resolveTaskRolloverTimezone,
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

test('resolveTaskRolloverTimezone prefers assignee timezone, then owner, then UTC (D4)', () => {
  const users = {
    alice: { timezone: 'America/New_York' },
    bob: { morningBriefing: { timezone: 'Asia/Tokyo' } },
    carol: {},
  };
  assert.equal(
    resolveTaskRolloverTimezone({ ownerId: 'alice', assigneeId: 'bob' }, users),
    'Asia/Tokyo'
  );
  assert.equal(
    resolveTaskRolloverTimezone({ ownerId: 'alice', assigneeId: 'carol' }, users),
    'America/New_York'
  );
  assert.equal(
    resolveTaskRolloverTimezone({ ownerId: 'carol', assigneeId: 'carol' }, users),
    'UTC'
  );
});

test('planServerRecurringRollover respects international date line (UTC+14 vs UTC-12) and DST transitions (D4)', () => {
  // 2026-06-15T11:00:00Z:
  // - Pacific/Kiritimati (UTC+14) is 2026-06-16 01:00 (past midnight -> rolls over 2026-06-15)
  // - Etc/GMT+12 (UTC-12) is 2026-06-14 23:00 (still yesterday -> must NOT roll over 2026-06-15)
  const utcInstant = new Date('2026-06-15T11:00:00.000Z');
  const users = {
    kiritimati: { timezone: 'Pacific/Kiritimati' },
    baker: { timezone: 'Etc/GMT+12' },
    ny: { timezone: 'America/New_York' },
  };

  const baseDaily = {
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'ny',
    assignmentStatus: 'accepted',
    title: 'Daily Standup',
    status: 'todo',
    scheduledDate: '2026-06-15',
    recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
  };

  const plan = planServerRecurringRollover(
    [
      { ...baseDaily, id: 't-kiri', assigneeId: 'kiritimati', recurrenceSeriesId: 's-kiri' },
      { ...baseDaily, id: 't-baker', assigneeId: 'baker', recurrenceSeriesId: 's-baker' },
    ],
    users,
    utcInstant
  );

  // Only Pacific/Kiritimati rolled over; Etc/GMT+12 stayed open
  assert.equal(plan.length, 1);
  assert.equal(plan[0].archivedTaskId, 't-kiri');
  assert.equal(plan[0].archivedPatch.updatedByUid, 'system');
  assert.ok(plan[0].spawnedTask);
  assert.equal(plan[0].spawnedTask.scheduledDate, '2026-06-16');
  // Original ownerId & assignmentStatus preserved (never flipped!)
  assert.equal(plan[0].spawnedTask.ownerId, 'ny');
  assert.equal(plan[0].spawnedTask.assigneeId, 'kiritimati');
  assert.equal(plan[0].spawnedTask.assignmentStatus, 'accepted');
  assert.equal(plan[0].spawnedTask.updatedByUid, 'system');

  // DST spring-forward in America/New_York (2026-03-08):
  // 2026-03-08T04:30:00Z is 2026-03-07 23:30 EST -> must NOT roll over 2026-03-07 yet
  const beforeDstMidnight = new Date('2026-03-08T04:30:00.000Z');
  const nyTask = {
    ...baseDaily,
    id: 't-ny',
    assigneeId: 'ny',
    scheduledDate: '2026-03-07',
    recurrenceSeriesId: 's-ny',
  };
  assert.equal(planServerRecurringRollover([nyTask], users, beforeDstMidnight).length, 0);

  // 2026-03-08T05:30:00Z is 2026-03-08 00:30 EST -> rolls over 2026-03-07 to 2026-03-08
  const afterDstMidnight = new Date('2026-03-08T05:30:00.000Z');
  const dstPlan = planServerRecurringRollover([nyTask], users, afterDstMidnight);
  assert.equal(dstPlan.length, 1);
  assert.equal(dstPlan[0].spawnedTask.scheduledDate, '2026-03-08');
});
