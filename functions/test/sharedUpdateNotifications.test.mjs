import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTOR_NOTIF_MAX_PER_WINDOW,
  ACTOR_NOTIF_WINDOW_MS,
  computeSharedNoteRecipients,
  computeSharedTaskRecipients,
  evaluateActorNotificationRateLimit,
  shouldEmitSharedUpdateNotification,
  summarizeSharedUpdate,
} from '../lib/sharedUpdateNotifications.js';

test('computeSharedNoteRecipients excludes private notes, actor, and non-members', () => {
  const members = new Set(['u-alex', 'u-sam']);

  assert.deepEqual(
    computeSharedNoteRecipients(
      {
        isPrivate: true,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex', 'u-sam'],
        updatedByUid: 'u-alex',
      },
      members
    ),
    []
  );

  // Adversary / departed member uid outside household is stripped
  assert.deepEqual(
    computeSharedNoteRecipients(
      {
        isPrivate: false,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex', 'u-sam', 'u-intruder'],
        updatedByUid: 'u-alex',
      },
      members
    ),
    ['u-sam']
  );

  // Missing actor returns empty
  assert.deepEqual(
    computeSharedNoteRecipients(
      {
        isPrivate: false,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex', 'u-sam'],
      },
      members
    ),
    []
  );

  // Spoofed cross-household updatedByUid is rejected so victim displayName can never be leaked
  assert.deepEqual(
    computeSharedNoteRecipients(
      {
        isPrivate: false,
        ownerId: 'u-alex',
        assignedUserIds: ['u-alex', 'u-sam'],
        updatedByUid: 'u-other-household-victim',
      },
      members
    ),
    []
  );
});

test('computeSharedTaskRecipients includes owner, assignee, sharedAssignees, and watchers minus actor', () => {
  const members = new Set(['u-alex', 'u-sam', 'u-jamie']);

  const recipients = computeSharedTaskRecipients(
    {
      isPrivate: false,
      ownerId: 'u-alex',
      assigneeId: 'u-sam',
      sharedAssigneeIds: ['u-jamie', 'u-departed'],
      watcherUids: ['u-alex'],
      updatedByUid: 'u-sam',
    },
    members
  );
  assert.deepEqual(recipients.sort(), ['u-alex', 'u-jamie']);

  // Solo task never notifies
  assert.deepEqual(
    computeSharedTaskRecipients(
      {
        isPrivate: false,
        ownerId: 'u-alex',
        assigneeId: 'u-alex',
        updatedByUid: 'u-alex',
      },
      members
    ),
    []
  );
});

test('summarizeSharedUpdate highlights newly added items vs general updates', () => {
  const singleAdded = summarizeSharedUpdate({
    kind: 'note',
    editorName: 'Sam',
    title: 'Groceries',
    beforeItems: [{ id: 'c1', text: 'Milk' }],
    afterItems: [
      { id: 'c1', text: 'Milk' },
      { id: 'c2', text: 'Eggs' },
    ],
  });
  assert.equal(singleAdded.addedNewItem, true);
  assert.equal(singleAdded.body, 'Sam added "Eggs" to Groceries');

  const multiAdded = summarizeSharedUpdate({
    kind: 'task',
    editorName: 'Alex',
    title: 'Trip Prep',
    beforeItems: [],
    afterItems: [
      { id: 's1', title: 'Tent' },
      { id: 's2', title: 'Lantern' },
    ],
  });
  assert.equal(multiAdded.addedNewItem, true);
  assert.equal(multiAdded.body, 'Alex added 2 items to Trip Prep');

  const toggleOnly = summarizeSharedUpdate({
    kind: 'note',
    editorName: 'Sam',
    title: 'Groceries',
    beforeItems: [{ id: 'c1', text: 'Milk' }],
    afterItems: [{ id: 'c1', text: 'Milk' }],
  });
  assert.equal(toggleOnly.addedNewItem, false);
  assert.equal(toggleOnly.body, 'Sam updated Groceries');
});

test('shouldEmitSharedUpdateNotification skips creates, unchanged updatedAt, and system writes (M3)', () => {
  const members = new Set(['u-alex', 'u-sam']);

  // Create (!beforeExists) must never emit "X updated"
  assert.equal(
    shouldEmitSharedUpdateNotification({
      beforeExists: false,
      afterUpdatedAt: '2026-12-30T10:00:00.000Z',
      afterUpdatedByUid: 'u-alex',
      householdMemberUids: members,
    }),
    false
  );

  // Server-originated write ('system') must never emit "X updated"
  assert.equal(
    shouldEmitSharedUpdateNotification({
      beforeExists: true,
      beforeUpdatedAt: '2026-12-30T09:00:00.000Z',
      afterUpdatedAt: '2026-12-30T10:00:00.000Z',
      afterUpdatedByUid: 'system',
      householdMemberUids: members,
    }),
    false
  );

  // Same updatedAt (e.g. metadata-only server stamp) skipped
  assert.equal(
    shouldEmitSharedUpdateNotification({
      beforeExists: true,
      beforeUpdatedAt: '2026-12-30T10:00:00.000Z',
      afterUpdatedAt: '2026-12-30T10:00:00.000Z',
      afterUpdatedByUid: 'u-alex',
      householdMemberUids: members,
    }),
    false
  );

  // Real member update emits
  assert.equal(
    shouldEmitSharedUpdateNotification({
      beforeExists: true,
      beforeUpdatedAt: '2026-12-30T09:00:00.000Z',
      afterUpdatedAt: '2026-12-30T10:00:00.000Z',
      afterUpdatedByUid: 'u-alex',
      householdMemberUids: members,
    }),
    true
  );
});

test('evaluateActorNotificationRateLimit caps rapid updates per actor and resets after window (M1)', () => {
  const t0 = 1_700_000_000_000;
  let state = undefined;
  for (let i = 0; i < ACTOR_NOTIF_MAX_PER_WINDOW; i++) {
    const res = evaluateActorNotificationRateLimit(state, t0 + i * 1000);
    assert.equal(res.allowed, true);
    state = res.nextState;
  }

  // Next event inside window is blocked
  const blocked = evaluateActorNotificationRateLimit(state, t0 + 60_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.nextState.count, ACTOR_NOTIF_MAX_PER_WINDOW);

  // After window elapses, actor is allowed again with count reset to 1
  const afterWindow = evaluateActorNotificationRateLimit(state, t0 + ACTOR_NOTIF_WINDOW_MS + 1);
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.nextState.count, 1);
});
