import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveSnapshotMarkdown,
  computeDriveDirtySchedule,
  computeNextLocalMidnightMs,
  computePersonalBandwidthSummary,
  DRIVE_DEBOUNCE_DELAY_MS,
  DRIVE_DIRTY_WRITE_THROTTLE_MS,
  DRIVE_MAX_DEBOUNCE_WAIT_MS,
  DRIVE_SNAPSHOT_MAX_BYTES,
  shouldRevokeGoogleOAuthToken,
} from '../lib/driveSnapshot.js';

const BASE_USER = {
  uid: 'alice',
  displayName: 'Alice',
  email: 'alice@example.com',
  householdId: 'hh-1',
  timezone: 'America/New_York',
  bandwidth: {
    metricName: 'Energy',
    dailyActiveHours: 8,
    weekdayCapacity: [70, 100, 100, 100, 100, 90, 70],
    includeCalendarEvents: true,
    defaultCalendarComplexity: 'medium',
    warningThresholdPct: 85,
    complexityMultipliers: { low: 0.75, medium: 1.0, high: 1.5, draining: 2.0 },
  },
};

test('computePersonalBandwidthSummary matches client formula and isolates personal data', () => {
  const summary = computePersonalBandwidthSummary({
    uid: 'alice',
    dateStr: '2026-12-31', // Thursday (index 4 -> 100% default, overridden below to 60%)
    tasks: [
      {
        id: 't1',
        householdId: 'hh-1',
        ownerId: 'alice',
        assigneeId: 'alice',
        title: 'Done deep work',
        status: 'done',
        scheduledDate: '2026-12-31',
        durationMinutes: 60,
        complexity: 'high', // (60/480)*100*1.5 = 18.75 -> 19%
      },
      {
        id: 't2',
        householdId: 'hh-1',
        ownerId: 'alice',
        assigneeId: 'alice',
        title: 'Open routine',
        status: 'todo',
        scheduledDate: '2026-12-31',
        durationMinutes: 60,
        complexity: 'low', // (60/480)*100*0.75 = 9.375 -> 9%
      },
      {
        id: 't-someday',
        householdId: 'hh-1',
        ownerId: 'alice',
        assigneeId: 'alice',
        title: 'Someday ignored',
        status: 'todo',
        isSomeday: true,
        scheduledDate: '2026-12-31',
        durationMinutes: 120,
      },
      {
        id: 't-pending',
        householdId: 'hh-1',
        ownerId: 'bob',
        assigneeId: 'alice',
        assignmentStatus: 'pending',
        title: 'Pending ignored',
        status: 'todo',
        scheduledDate: '2026-12-31',
        durationMinutes: 120,
      },
      {
        id: 't-bob',
        householdId: 'hh-1',
        ownerId: 'bob',
        assigneeId: 'bob',
        title: 'Bob task ignored',
        status: 'todo',
        scheduledDate: '2026-12-31',
        durationMinutes: 240,
      },
    ],
    calendarEvents: [
      {
        id: 'ev1',
        uid: 'alice',
        date: '2026-12-31',
        startTime: '10:00',
        endTime: '11:00',
        durationMinutes: 60,
        title: 'Dentist',
        complexity: 'medium', // (60/480)*100*1.0 = 12.5 -> 13%
      },
      {
        id: 'ev-excluded',
        uid: 'alice',
        date: '2026-12-31',
        durationMinutes: 120,
        title: 'Lunch',
        excludeFromBandwidth: true,
      },
      {
        id: 'ev-bob',
        uid: 'bob',
        date: '2026-12-31',
        durationMinutes: 180,
        title: 'Bob meeting',
      },
    ],
    dailyOverrides: [
      { uid: 'alice', date: '2026-12-31', capacityPct: 60, label: 'Low-Energy Day' },
      { uid: 'bob', date: '2026-12-31', capacityPct: 20, label: 'Bob override' },
    ],
    settings: BASE_USER.bandwidth,
  });

  assert.equal(summary.metricName, 'Energy');
  assert.equal(summary.capacityPct, 60);
  assert.equal(summary.overrideLabel, 'Low-Energy Day');
  assert.equal(summary.usedPct, 19);
  assert.equal(summary.expectedTasksPct, 9);
  assert.equal(summary.calendarEventsPct, 13);
  assert.equal(summary.totalExpectedPct, 41);
  assert.equal(summary.remainingHeadroomPct, 19);
  assert.equal(summary.overflowPct, 0);
  assert.equal(summary.status, 'Calm');
});

test('buildDriveSnapshotMarkdown enforces cross-member privacy, private toggle, secret redaction, and attachment safety', () => {
  const tasks = [
    {
      id: 't-shared',
      householdId: 'hh-1',
      listId: 'l-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: false,
      title: 'Buy groceries',
      status: 'todo',
      scheduledDate: '2026-12-31',
      attachments: [{ name: 'receipt.pdf', dataUrl: 'data:application/pdf;base64,TOP_SECRET_BLOB' }],
    },
    {
      id: 't-alice-priv',
      householdId: 'hh-1',
      listId: 'l-1',
      ownerId: 'alice',
      assigneeId: 'alice',
      isPrivate: true,
      title: 'Alice private errand',
      status: 'todo',
      scheduledDate: '2026-12-31',
    },
    {
      id: 't-bob-priv',
      householdId: 'hh-1',
      listId: 'l-1',
      ownerId: 'bob',
      assigneeId: 'bob',
      isPrivate: true,
      title: 'Bob secret surprise gift',
      status: 'todo',
      scheduledDate: '2026-12-31',
    },
    {
      id: 't-other-hh',
      householdId: 'hh-other',
      listId: 'l-x',
      ownerId: 'eve',
      assigneeId: 'eve',
      isPrivate: false,
      title: 'Eve household task',
      status: 'todo',
      scheduledDate: '2026-12-31',
    },
  ];

  const notes = [
    {
      id: 'n-shared',
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: false,
      title: 'House Info',
      content: 'Important contacts',
      customFields: [
        { label: 'Wi-Fi PIN', type: 'secret', value: '998877', masked: false },
        { label: 'Alarm Code', type: 'text', value: '4321', masked: true },
        { label: 'Plumber', type: 'phone', value: '555-0100', masked: false },
      ],
      attachments: [{ name: 'manual.pdf', dataUrl: 'data:application/pdf;base64,NEVER_LEAK_ME' }],
    },
    {
      id: 'n-alice-priv',
      householdId: 'hh-1',
      ownerId: 'alice',
      isPrivate: true,
      title: 'Alice Diary',
      content: 'Personal thoughts',
    },
    {
      id: 'n-bob-priv',
      householdId: 'hh-1',
      ownerId: 'bob',
      isPrivate: true,
      title: 'Bob Private Note',
      content: 'Bob secret content',
    },
  ];

  // 1) includePrivate: false, includeNotes: true
  const mdDefault = buildDriveSnapshotMarkdown({
    uid: 'alice',
    user: BASE_USER,
    householdName: 'Home',
    todayStr: '2026-12-31',
    nowIso: '2026-12-31T16:00:00.000Z',
    timeZone: 'America/New_York',
    tasks,
    lists: [{ id: 'l-1', name: 'Errands', isPrivate: false, ownerId: 'alice' }],
    tags: [],
    notes,
    noteLists: [],
    calendarEvents: [],
    dailyOverrides: [],
    options: { includeNotes: true, includePrivate: false },
  });

  assert.match(mdDefault, /Buy groceries/);
  assert.doesNotMatch(mdDefault, /Alice private errand/);
  assert.doesNotMatch(mdDefault, /Bob secret surprise gift/);
  assert.doesNotMatch(mdDefault, /Eve household task/);
  assert.match(mdDefault, /House Info/);
  assert.doesNotMatch(mdDefault, /Alice Diary/);
  assert.doesNotMatch(mdDefault, /Bob Private Note/);
  // Secret and masked fields must ALWAYS be redacted
  assert.match(mdDefault, /Wi-Fi PIN: \[REDACTED\]/);
  assert.match(mdDefault, /Alarm Code: \[REDACTED\]/);
  assert.doesNotMatch(mdDefault, /998877/);
  assert.doesNotMatch(mdDefault, /4321/);
  // Unmasked non-secret phone field is preserved
  assert.match(mdDefault, /Plumber: 555-0100/);
  // Attachment names included, base64 blobs never leaked
  assert.match(mdDefault, /\[Attachments: receipt\.pdf\]/);
  assert.match(mdDefault, /\[Attachments: manual\.pdf\]/);
  assert.doesNotMatch(mdDefault, /TOP_SECRET_BLOB/);
  assert.doesNotMatch(mdDefault, /NEVER_LEAK_ME/);

  // 2) includePrivate: true STILL excludes Bob's private tasks/notes and STILL redacts secrets
  const mdWithPrivate = buildDriveSnapshotMarkdown({
    uid: 'alice',
    user: BASE_USER,
    householdName: 'Home',
    todayStr: '2026-12-31',
    nowIso: '2026-12-31T16:00:00.000Z',
    timeZone: 'America/New_York',
    tasks,
    lists: [{ id: 'l-1', name: 'Errands', isPrivate: false, ownerId: 'alice' }],
    tags: [],
    notes,
    noteLists: [],
    calendarEvents: [],
    dailyOverrides: [],
    options: { includeNotes: true, includePrivate: true },
  });

  assert.match(mdWithPrivate, /Alice private errand/);
  assert.match(mdWithPrivate, /Alice Diary/);
  assert.doesNotMatch(mdWithPrivate, /Bob secret surprise gift/);
  assert.doesNotMatch(mdWithPrivate, /Bob Private Note/);
  assert.doesNotMatch(mdWithPrivate, /998877/);
  assert.doesNotMatch(mdWithPrivate, /4321/);

  // 3) includeNotes: false omits Notes section completely
  const mdNoNotes = buildDriveSnapshotMarkdown({
    uid: 'alice',
    user: BASE_USER,
    householdName: 'Home',
    todayStr: '2026-12-31',
    nowIso: '2026-12-31T16:00:00.000Z',
    timeZone: 'America/New_York',
    tasks,
    lists: [{ id: 'l-1', name: 'Errands', isPrivate: false, ownerId: 'alice' }],
    tags: [],
    notes,
    noteLists: [],
    calendarEvents: [],
    dailyOverrides: [],
    options: { includeNotes: false, includePrivate: false },
  });

  assert.doesNotMatch(mdNoNotes, /## Notes/);
  assert.doesNotMatch(mdNoNotes, /House Info/);
});

test('buildDriveSnapshotMarkdown enforces 500 KB max byte cap cleanly without corrupting UTF-8', () => {
  const hugeNotes = Array.from({ length: 120 }, (_, i) => ({
    id: `n-${i}`,
    householdId: 'hh-1',
    ownerId: 'alice',
    isPrivate: false,
    title: `Huge Note ${i}`,
    content: '🚀'.repeat(1500),
  }));

  const md = buildDriveSnapshotMarkdown({
    uid: 'alice',
    user: BASE_USER,
    householdName: 'Home',
    todayStr: '2026-12-31',
    nowIso: '2026-12-31T16:00:00.000Z',
    timeZone: 'America/New_York',
    tasks: [],
    lists: [],
    tags: [],
    notes: hugeNotes,
    noteLists: [],
    calendarEvents: [],
    dailyOverrides: [],
    options: { includeNotes: true, includePrivate: false },
  });

  assert.ok(Buffer.byteLength(md, 'utf8') <= DRIVE_SNAPSHOT_MAX_BYTES);
  assert.match(md, /\[Snapshot truncated to stay within 500 KB limit\.\]/);
  assert.equal(md.includes('\uFFFD'), false, 'UTF-8 truncation must not emit replacement character U+FFFD');
});

test('computeDriveDirtySchedule implements 15m sliding debounce, 30m max cap, and 60s write throttle', () => {
  const t0 = 1_700_000_000_000;

  // Initial edit -> 15 min delay
  const first = computeDriveDirtySchedule({ nowMs: t0, existingDirty: false });
  assert.equal(first.shouldWrite, true);
  assert.equal(first.firstDirtyAt, t0);
  assert.equal(first.nextSyncAt, t0 + DRIVE_DEBOUNCE_DELAY_MS);

  // Edit 30s later -> throttled
  const throttled = computeDriveDirtySchedule({
    nowMs: t0 + DRIVE_DIRTY_WRITE_THROTTLE_MS - 1000,
    existingDirty: true,
    existingFirstDirtyAt: first.firstDirtyAt,
    existingLastDirtyAt: first.lastDirtyAt,
  });
  assert.equal(throttled.shouldWrite, false);

  // Edit 10m later -> slides nextSyncAt to t0 + 25m (still under 30m cap)
  const slide = computeDriveDirtySchedule({
    nowMs: t0 + 10 * 60_000,
    existingDirty: true,
    existingFirstDirtyAt: first.firstDirtyAt,
    existingLastDirtyAt: first.lastDirtyAt,
  });
  assert.equal(slide.shouldWrite, true);
  assert.equal(slide.firstDirtyAt, t0);
  assert.equal(slide.nextSyncAt, t0 + 25 * 60_000);

  // Edit 20m later -> capped at firstDirtyAt + 30m (not t0 + 35m)
  const capped = computeDriveDirtySchedule({
    nowMs: t0 + 20 * 60_000,
    existingDirty: true,
    existingFirstDirtyAt: first.firstDirtyAt,
    existingLastDirtyAt: slide.lastDirtyAt,
  });
  assert.equal(capped.shouldWrite, true);
  assert.equal(capped.nextSyncAt, t0 + DRIVE_MAX_DEBOUNCE_WAIT_MS);
});

test('computeNextLocalMidnightMs returns a valid future next-midnight timestamp', () => {
  const now = new Date('2026-12-31T16:15:00.000Z'); // 11:15 AM EST
  const nextMidnight = computeNextLocalMidnightMs(now, 'America/New_York');
  const deltaHours = (nextMidnight - now.getTime()) / (60 * 60 * 1000);
  // 11:15 AM -> midnight + 10m is ~12.92 hours away
  assert.ok(deltaHours > 12.5 && deltaHours < 13.5, `unexpected deltaHours=${deltaHours}`);
});

test('shouldRevokeGoogleOAuthToken prevents revoking sibling Google integration', () => {
  assert.equal(shouldRevokeGoogleOAuthToken(true), false);
  assert.equal(shouldRevokeGoogleOAuthToken(false), true);
});
