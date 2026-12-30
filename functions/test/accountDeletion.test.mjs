import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRetiredHouseholdPatch,
  cleanupStorageForAccountDeletion,
  computeSharedWorkspaceDeletableStoragePaths,
} from '../lib/accountDeletion.js';

test('buildRetiredHouseholdPatch retires solo households in place without deleting doc', () => {
  assert.deepEqual(buildRetiredHouseholdPatch(), {
    memberUids: [],
    memberEmails: [],
    inviteCode: '',
  });
});

test('cleanupStorageForAccountDeletion deletes entire workspace prefix for solo workspace', async () => {
  const prefixCalls = [];
  const fileDeletes = [];
  const fakeBucket = {
    async deleteFiles(opts) {
      prefixCalls.push(opts.prefix);
    },
    file(path) {
      return {
        async delete() {
          fileDeletes.push(path);
        },
      };
    },
  };

  const res = await cleanupStorageForAccountDeletion({
    bucket: fakeBucket,
    householdId: 'ws-solo1234',
    isSoloWorkspace: true,
  });

  assert.equal(res.mode, 'prefix');
  assert.deepEqual(prefixCalls, ['workspaces/ws-solo1234/']);
  assert.deepEqual(fileDeletes, []);
});

test('computeSharedWorkspaceDeletableStoragePaths preserves attachments still referenced by shared items and rejects cross-workspace paths', () => {
  const paths = computeSharedWorkspaceDeletableStoragePaths({
    householdId: 'ws-shared',
    deletedPrivateDocs: [
      {
        attachments: [
          { storagePath: 'workspaces/ws-shared/notes/private-only.png' },
          { storagePath: 'workspaces/ws-shared/notes/shared-still-used.pdf' },
          { storagePath: 'workspaces/ws-other/notes/cross-tenant.png' },
        ],
      },
      {
        attachments: [
          { storagePath: 'workspaces/ws-shared/notes/private-only.png' },
        ],
      },
    ],
    remainingDocs: [
      {
        attachments: [
          { storagePath: 'workspaces/ws-shared/notes/shared-still-used.pdf' },
        ],
      },
    ],
  });

  assert.deepEqual(paths, ['workspaces/ws-shared/notes/private-only.png']);
});

test('cleanupStorageForAccountDeletion deletes only unreferenced private files in shared workspace', async () => {
  const prefixCalls = [];
  const fileDeletes = [];
  const fakeBucket = {
    async deleteFiles(opts) {
      prefixCalls.push(opts.prefix);
    },
    file(path) {
      return {
        async delete(opts) {
          fileDeletes.push({ path, ignoreNotFound: opts?.ignoreNotFound });
        },
      };
    },
  };

  const res = await cleanupStorageForAccountDeletion({
    bucket: fakeBucket,
    householdId: 'ws-shared',
    isSoloWorkspace: false,
    deletedPrivateDocs: [
      {
        attachments: [
          { storagePath: 'workspaces/ws-shared/tasks/a.jpg' },
          { storagePath: 'workspaces/ws-shared/tasks/shared.jpg' },
        ],
      },
    ],
    remainingDocs: [
      {
        attachments: [{ storagePath: 'workspaces/ws-shared/tasks/shared.jpg' }],
      },
    ],
  });

  assert.equal(res.mode, 'refcounted');
  assert.deepEqual(prefixCalls, []);
  assert.deepEqual(fileDeletes, [
    { path: 'workspaces/ws-shared/tasks/a.jpg', ignoreNotFound: true },
  ]);
});
