import { describe, expect, it, vi } from 'vitest';
import {
  collectUnreferencedStoragePaths,
  computeStoragePathsToDeleteOnCommit,
  scheduleDeferredAttachmentCleanup,
} from './attachmentReconciliation';
import { NoteAttachment } from '../types/models';

const makeAtt = (id: string, storagePath?: string): NoteAttachment => ({
  id,
  name: `${id}.jpg`,
  dataUrl: `https://example.com/${id}.jpg`,
  storagePath,
  mimeType: 'image/jpeg',
  addedAt: '2026-12-30T10:00:00.000Z',
});

describe('computeStoragePathsToDeleteOnCommit (D1)', () => {
  it('deletes removed initial attachments that are not referenced elsewhere', () => {
    const attA = makeAtt('a', 'workspaces/hh1/a.jpg');
    const attB = makeAtt('b', 'workspaces/hh1/b.jpg');
    const result = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA, attB],
      unsavedUploads: [],
      finalCommittedAttachments: [attB],
      otherTasks: [],
      otherNotes: [],
    });
    expect(result).toEqual(['workspaces/hh1/a.jpg']);
  });

  it('preserves attachment on "Use Theirs" conflict resolution and cleans up discarded local upload', () => {
    const attA = makeAtt('a', 'workspaces/hh1/a.jpg');
    const attRemoteC = makeAtt('c', 'workspaces/hh1/c.jpg');
    // User locally removed attA and uploaded local-b.jpg, then chose "Use Theirs" -> finalCommitted = [attA, attRemoteC]
    const result = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA],
      baseAttachments: [attA],
      unsavedUploads: ['workspaces/hh1/local-b.jpg'],
      finalCommittedAttachments: [attA, attRemoteC],
      otherTasks: [],
      otherNotes: [],
    });
    expect(result).toEqual(['workspaces/hh1/local-b.jpg']);
  });

  it('keeps both local upload and remote attachment on "Keep Both" conflict resolution', () => {
    const attA = makeAtt('a', 'workspaces/hh1/a.jpg');
    const attB = makeAtt('b', 'workspaces/hh1/local-b.jpg');
    const attC = makeAtt('c', 'workspaces/hh1/remote-c.jpg');
    const result = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA],
      baseAttachments: [attA],
      unsavedUploads: ['workspaces/hh1/local-b.jpg'],
      finalCommittedAttachments: [attA, attB, attC],
      otherTasks: [],
      otherNotes: [],
    });
    expect(result).toEqual([]);
  });

  it('does not delete a path still referenced by another task or note', () => {
    const attA = makeAtt('a', 'workspaces/hh1/shared.jpg');
    const attB = makeAtt('b', 'workspaces/hh1/orphan.jpg');
    const result = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA, attB],
      unsavedUploads: [],
      finalCommittedAttachments: [],
      otherTasks: [{ id: 'task-other', attachments: [attA] }],
      otherNotes: [],
    });
    expect(result).toEqual(['workspaces/hh1/orphan.jpg']);

    const resultViaNote = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA],
      unsavedUploads: [],
      finalCommittedAttachments: [],
      otherTasks: [],
      otherNotes: [{ id: 'note-other', attachments: [attA] }],
    });
    expect(resultViaNote).toEqual([]);
  });

  it('cleans up remotely-added attachment that was later removed locally before saving', () => {
    const attA = makeAtt('a', 'workspaces/hh1/a.jpg');
    const attRemote = makeAtt('r', 'workspaces/hh1/remote-added.jpg');
    const result = computeStoragePathsToDeleteOnCommit({
      initialAttachments: [attA],
      baseAttachments: [attA, attRemote],
      unsavedUploads: [],
      finalCommittedAttachments: [attA],
      otherTasks: [],
      otherNotes: [],
    });
    expect(result).toEqual(['workspaces/hh1/remote-added.jpg']);
  });
});

describe('collectUnreferencedStoragePaths', () => {
  it('returns only paths from deleted items not referenced by remaining tasks or notes', () => {
    const shared = makeAtt('s', 'workspaces/hh1/shared.jpg');
    const onlyDeleted = makeAtt('d', 'workspaces/hh1/deleted-only.jpg');
    const inlineOnly = makeAtt('i');
    const result = collectUnreferencedStoragePaths({
      deletedItems: [{ id: 't1', attachments: [shared, onlyDeleted, inlineOnly] }],
      remainingTasks: [{ id: 't2', attachments: [shared] }],
      remainingNotes: [],
    });
    expect(result).toEqual(['workspaces/hh1/deleted-only.jpg']);
  });
});

describe('scheduleDeferredAttachmentCleanup', () => {
  it('deletes unreferenced attachments after delay and cancels cleanly on Undo', () => {
    vi.useFakeTimers();
    try {
      const deleted: string[] = [];
      const att = makeAtt('a', 'workspaces/hh1/removed.jpg');
      const cancel = scheduleDeferredAttachmentCleanup({
        deletedItems: [{ id: 't1', attachments: [att] }],
        getRemainingState: () => ({ tasks: [], notes: [] }),
        deleteFromStorage: (p) => deleted.push(p),
        delayMs: 5000,
      });

      // Undo before delay expires cancels Storage deletion
      vi.advanceTimersByTime(2000);
      cancel();
      vi.advanceTimersByTime(5000);
      expect(deleted).toEqual([]);

      // Without cancel, unreferenced path is deleted after delay
      scheduleDeferredAttachmentCleanup({
        deletedItems: [{ id: 't1', attachments: [att] }],
        getRemainingState: () => ({ tasks: [], notes: [] }),
        deleteFromStorage: (p) => deleted.push(p),
        delayMs: 5000,
      });
      vi.advanceTimersByTime(5000);
      expect(deleted).toEqual(['workspaces/hh1/removed.jpg']);
    } finally {
      vi.useRealTimers();
    }
  });
});
