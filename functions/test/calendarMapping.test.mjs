import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMinutesToWallClock,
  buildGoogleEventBodyFromTask,
  buildPullPatchFromGoogleEvent,
  eventDiffersFromTask,
  formatTaskEventTitle,
  getUserTaskCalendarId,
  getUserTimeZone,
  isActionableTask,
  isAutoPushTasksEnabled,
  isGoogleCalendarEventDoc,
  resolveSelectedCalendars,
  sanitizeDocId,
  shiftDateYmd,
  shouldPullFromGoogleEvent,
  stripCompletedPrefix,
  taskSyncFieldsUnchanged,
} from '../lib/calendarMapping.js';

const baseTask = {
  id: 'task-1',
  householdId: 'hh-1',
  assigneeId: 'uid-1',
  assignmentStatus: 'accepted',
  title: 'Review Q3 budget',
  notes: 'Check spreadsheet',
  status: 'todo',
  scheduledDate: '2026-05-12',
  scheduledTime: '14:00',
  durationMinutes: 45,
  googleCalendarEventId: 'gcal-ev-1',
  googleCalendarSyncedAt: '2026-05-12T10:00:00.000Z',
  updatedAt: '2026-05-12T10:00:00.000Z',
};

test('stripCompletedPrefix and formatTaskEventTitle handle completion prefix idempotently', () => {
  assert.equal(stripCompletedPrefix('✓ Finish report'), 'Finish report');
  assert.equal(stripCompletedPrefix('✓   Finish report  '), 'Finish report');
  assert.equal(stripCompletedPrefix('Finish report'), 'Finish report');

  assert.equal(formatTaskEventTitle('Finish report', 'done'), '✓ Finish report');
  assert.equal(formatTaskEventTitle('✓ Finish report', 'done'), '✓ Finish report');
  assert.equal(formatTaskEventTitle('✓ Finish report', 'todo'), 'Finish report');
  assert.equal(formatTaskEventTitle('', 'done'), '✓ Task');
});

test('isActionableTask excludes pending and declined assignments', () => {
  assert.equal(isActionableTask({ assignmentStatus: undefined }), true);
  assert.equal(isActionableTask({ assignmentStatus: 'accepted' }), true);
  assert.equal(isActionableTask({ assignmentStatus: 'pending' }), false);
  assert.equal(isActionableTask({ assignmentStatus: 'declined' }), false);
});

test('shiftDateYmd and addMinutesToWallClock handle rollovers accurately', () => {
  assert.equal(shiftDateYmd('2026-05-31', 1), '2026-06-01');
  assert.equal(shiftDateYmd('2026-01-01', -1), '2025-12-31');
  assert.equal(addMinutesToWallClock('2026-05-12', '14:30', 45), '2026-05-12T15:15:00');
  assert.equal(addMinutesToWallClock('2026-05-12', '23:30', 60), '2026-05-13T00:30:00');
});

test('buildGoogleEventBodyFromTask builds timed and all-day events with bandwidthTaskId', () => {
  const timed = buildGoogleEventBodyFromTask(baseTask, 'America/New_York');
  assert.equal(timed.summary, 'Review Q3 budget');
  assert.equal(timed.description, 'Check spreadsheet');
  assert.deepEqual(timed.start, { dateTime: '2026-05-12T14:00:00', timeZone: 'America/New_York' });
  assert.deepEqual(timed.end, { dateTime: '2026-05-12T14:45:00', timeZone: 'America/New_York' });
  assert.deepEqual(timed.extendedProperties, { private: { bandwidthTaskId: 'task-1' } });

  const doneShort = buildGoogleEventBodyFromTask(
    { ...baseTask, status: 'done', durationMinutes: 5 },
    'UTC'
  );
  assert.equal(doneShort.summary, '✓ Review Q3 budget');
  // Minimum duration enforced at 15 minutes
  assert.deepEqual(doneShort.end, { dateTime: '2026-05-12T14:15:00', timeZone: 'UTC' });

  const allDay = buildGoogleEventBodyFromTask(
    { ...baseTask, scheduledTime: null },
    'America/New_York'
  );
  assert.deepEqual(allDay.start, { date: '2026-05-12' });
  assert.deepEqual(allDay.end, { date: '2026-05-13' });
});

test('sanitizeDocId differentiates primary vs secondary calendars', () => {
  assert.equal(sanitizeDocId('u1', 'primary', 'ev@123!'), 'u1_ev123');
  const sec1 = sanitizeDocId('u1', 'work@group.calendar.google.com', 'ev123');
  const sec2 = sanitizeDocId('u1', 'family@group.calendar.google.com', 'ev123');
  assert.notEqual(sec1, 'u1_ev123');
  assert.notEqual(sec1, sec2);
  assert.match(sec1, /^u1_[0-9a-f]{8}_ev123$/);
});

test('user calendar preference helpers respect manual push mode and fallbacks', () => {
  assert.equal(isAutoPushTasksEnabled({}), true);
  assert.equal(isAutoPushTasksEnabled({ calendarTaskPushMode: 'auto' }), true);
  assert.equal(isAutoPushTasksEnabled({ calendarTaskPushMode: 'manual' }), false);

  assert.equal(getUserTaskCalendarId({}), 'primary');
  assert.equal(getUserTaskCalendarId({ taskCalendarId: '  work-cal  ' }), 'work-cal');

  assert.equal(getUserTimeZone({ timezone: 'America/Chicago' }), 'America/Chicago');
  assert.equal(getUserTimeZone({ morningBriefing: { timezone: 'Europe/London' } }), 'Europe/London');
  assert.equal(getUserTimeZone({}), 'America/New_York');
});

test('resolveSelectedCalendars prioritizes overrides and drops stale calendar IDs', () => {
  const available = [
    { id: 'primary', summary: 'Primary', primary: true },
    { id: 'work@cal', summary: 'Work', primary: false },
  ];

  const r1 = resolveSelectedCalendars(
    available,
    ['work@cal', 'deleted@cal'],
    ['primary'],
    'work@cal',
    { taskCalendarId: 'primary' }
  );
  assert.deepEqual(r1.selectedIds, ['work@cal']);
  assert.equal(r1.taskCalendarId, 'work@cal');

  const r2 = resolveSelectedCalendars(
    available,
    ['deleted@cal'],
    undefined,
    'deleted@cal',
    {}
  );
  assert.deepEqual(r2.selectedIds, ['primary']);
  assert.equal(r2.taskCalendarId, 'primary');
});

test('eventDiffersFromTask detects changes and ignores matching events', () => {
  const matchingEv = {
    id: 'gcal-ev-1',
    summary: 'Review Q3 budget',
    description: 'Check spreadsheet',
    start: { dateTime: '2026-05-12T14:00:00Z' },
    end: { dateTime: '2026-05-12T14:45:00Z' },
  };
  assert.equal(eventDiffersFromTask(baseTask, matchingEv, 'UTC'), false);
  assert.equal(
    eventDiffersFromTask(baseTask, { ...matchingEv, summary: 'Renamed' }, 'UTC'),
    true
  );
  assert.equal(
    eventDiffersFromTask({ ...baseTask, status: 'done' }, matchingEv, 'UTC'),
    true
  );
  assert.equal(
    eventDiffersFromTask(
      baseTask,
      { ...matchingEv, end: { dateTime: '2026-05-12T15:00:00Z' } },
      'UTC'
    ),
    true
  );

  const allDayTask = { ...baseTask, scheduledTime: null };
  const allDayEv = {
    id: 'gcal-ev-1',
    summary: 'Review Q3 budget',
    description: 'Check spreadsheet',
    start: { date: '2026-05-12' },
    end: { date: '2026-05-13' },
  };
  assert.equal(eventDiffersFromTask(allDayTask, allDayEv, 'UTC'), false);
  assert.equal(
    eventDiffersFromTask(allDayTask, { ...allDayEv, start: { date: '2026-05-13' } }, 'UTC'),
    true
  );
});

test('shouldPullFromGoogleEvent applies 2-second conflict guard against updatedAt and syncedAt', () => {
  assert.equal(
    shouldPullFromGoogleEvent(
      { updatedAt: '2026-05-12T10:00:00.000Z', googleCalendarSyncedAt: '2026-05-12T10:00:00.000Z' },
      { updated: '2026-05-12T10:00:01.500Z' }
    ),
    false
  );
  assert.equal(
    shouldPullFromGoogleEvent(
      { updatedAt: '2026-05-12T10:00:00.000Z', googleCalendarSyncedAt: '2026-05-12T10:00:00.000Z' },
      { updated: '2026-05-12T10:00:03.000Z' }
    ),
    true
  );
  assert.equal(
    shouldPullFromGoogleEvent(
      { updatedAt: '2026-05-12T10:05:00.000Z', googleCalendarSyncedAt: '2026-05-12T10:00:00.000Z' },
      { updated: '2026-05-12T10:04:00.000Z' }
    ),
    false
  );
});

test('buildPullPatchFromGoogleEvent handles cancelled events, field updates, and no-ops', () => {
  const nowIso = '2026-05-12T12:00:00.000Z';

  // Cancelled event unlinks task
  const cancelPatch = buildPullPatchFromGoogleEvent(
    baseTask,
    { id: 'gcal-ev-1', status: 'cancelled' },
    'UTC',
    nowIso
  );
  assert.deepEqual(cancelPatch, {
    googleCalendarEventId: null,
    googleCalendarSyncedAt: nowIso,
    updatedByUid: 'system',
    updatedAt: nowIso,
  });

  // Already unlinked cancelled event -> null
  assert.equal(
    buildPullPatchFromGoogleEvent(
      { ...baseTask, googleCalendarEventId: null },
      { id: 'gcal-ev-1', status: 'cancelled' },
      'UTC',
      nowIso
    ),
    null
  );

  // Matching event -> null
  const unchanged = buildPullPatchFromGoogleEvent(
    baseTask,
    {
      id: 'gcal-ev-1',
      summary: 'Review Q3 budget',
      description: 'Check spreadsheet',
      start: { dateTime: '2026-05-12T14:00:00Z' },
      end: { dateTime: '2026-05-12T14:45:00Z' },
    },
    'UTC',
    nowIso
  );
  assert.equal(unchanged, null);

  // Rescheduled to all-day + renamed with ✓ prefix stripped
  const movedPatch = buildPullPatchFromGoogleEvent(
    baseTask,
    {
      id: 'gcal-ev-1',
      summary: '✓ Review Q4 budget',
      description: 'Updated notes',
      start: { date: '2026-05-15' },
      end: { date: '2026-05-16' },
    },
    'UTC',
    nowIso
  );
  assert.equal(movedPatch.title, 'Review Q4 budget');
  assert.equal(movedPatch.notes, 'Updated notes');
  assert.equal(movedPatch.scheduledDate, '2026-05-15');
  assert.equal(movedPatch.scheduledTime, null);
});

test('taskSyncFieldsUnchanged prevents infinite loops on calendar metadata-only writes', () => {
  // Metadata-only update must return true (skip trigger)
  assert.equal(
    taskSyncFieldsUnchanged(baseTask, {
      ...baseTask,
      googleCalendarEventId: 'new-ev-id',
      googleCalendarSyncedAt: '2026-05-12T11:00:00.000Z',
      updatedAt: '2026-05-12T11:00:00.000Z',
    }),
    true
  );

  // Any synced field change must return false (trigger sync)
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, title: 'New title' }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, status: 'done' }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, scheduledDate: '2026-05-13' }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, scheduledTime: '15:00' }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, durationMinutes: 60 }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, assigneeId: 'uid-2' }), false);
  assert.equal(taskSyncFieldsUnchanged(baseTask, { ...baseTask, assignmentStatus: 'pending' }), false);
});

test('isGoogleCalendarEventDoc matches Google & legacy events while preserving ICS feeds', () => {
  assert.equal(isGoogleCalendarEventDoc({ source: 'google' }), true);
  assert.equal(isGoogleCalendarEventDoc({}), true);
  assert.equal(isGoogleCalendarEventDoc(undefined), true);
  assert.equal(isGoogleCalendarEventDoc({ source: 'ics' }), false);
});
