import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSharedNoteRecipients,
  computeSharedTaskRecipients,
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
