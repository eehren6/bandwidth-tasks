import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackGeneralListDoc,
  selectFallbackSharedListId,
} from '../lib/listCleanup.js';

test('selectFallbackSharedListId prefers non-private General list and excludes deleted list (D2)', () => {
  const lists = [
    { id: 'list-deleted', name: 'General', isPrivate: false, order: 0 },
    { id: 'list-priv', name: 'General', isPrivate: true, order: 1 },
    { id: 'list-work', name: 'Work', isPrivate: false, order: 2 },
    { id: 'list-gen', name: ' general ', isPrivate: false, order: 3 },
  ];
  assert.equal(selectFallbackSharedListId(lists, 'list-deleted'), 'list-gen');
});

test('selectFallbackSharedListId falls back to lowest-order non-private list or null if none remain', () => {
  const lists = [
    { id: 'list-b', name: 'Backlog', isPrivate: false, order: 5 },
    { id: 'list-a', name: 'Errands', isPrivate: false, order: 1 },
    { id: 'list-p', name: 'Secret', isPrivate: true, order: 0 },
  ];
  assert.equal(selectFallbackSharedListId(lists, 'list-x'), 'list-a');
  assert.equal(selectFallbackSharedListId([{ id: 'list-p', name: 'Secret', isPrivate: true }], 'list-x'), null);
});

test('buildFallbackGeneralListDoc creates a valid non-private General list doc', () => {
  const doc = buildFallbackGeneralListDoc({
    listId: 'list-auto-1',
    householdId: 'hh-1',
    ownerId: 'u-alice',
  });
  assert.equal(doc.id, 'list-auto-1');
  assert.equal(doc.householdId, 'hh-1');
  assert.equal(doc.ownerId, 'u-alice');
  assert.equal(doc.name, 'General');
  assert.equal(doc.isPrivate, false);
});
