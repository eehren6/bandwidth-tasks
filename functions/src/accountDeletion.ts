export interface StorageFileLike {
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
}

export interface StorageBucketLike {
  deleteFiles(options: { prefix: string }): Promise<unknown>;
  file(path: string): StorageFileLike;
}

export function buildRetiredHouseholdPatch(): {
  memberUids: string[];
  memberEmails: string[];
  inviteCode: string;
} {
  return {
    memberUids: [],
    memberEmails: [],
    inviteCode: '',
  };
}

export function extractStoragePathsFromDoc(
  data: Record<string, unknown> | undefined,
  householdId: string
): string[] {
  if (!data || !householdId) return [];
  const prefix = `workspaces/${householdId}/`;
  const attachments = data.attachments;
  if (!Array.isArray(attachments)) return [];
  const paths: string[] = [];
  for (const att of attachments) {
    if (att && typeof att === 'object') {
      const storagePath = (att as Record<string, unknown>).storagePath;
      if (typeof storagePath === 'string' && storagePath.startsWith(prefix)) {
        paths.push(storagePath);
      }
    }
  }
  return paths;
}

export function computeSharedWorkspaceDeletableStoragePaths(params: {
  householdId: string;
  deletedPrivateDocs: Array<Record<string, unknown> | undefined>;
  remainingDocs: Array<Record<string, unknown> | undefined>;
}): string[] {
  const { householdId, deletedPrivateDocs, remainingDocs } = params;
  if (!householdId) return [];

  const referencedByRemaining = new Set<string>();
  for (const docData of remainingDocs) {
    for (const p of extractStoragePathsFromDoc(docData, householdId)) {
      referencedByRemaining.add(p);
    }
  }

  const toDelete = new Set<string>();
  for (const docData of deletedPrivateDocs) {
    for (const p of extractStoragePathsFromDoc(docData, householdId)) {
      if (!referencedByRemaining.has(p)) {
        toDelete.add(p);
      }
    }
  }
  return Array.from(toDelete);
}

export async function cleanupStorageForAccountDeletion(params: {
  bucket: StorageBucketLike;
  householdId: string;
  isSoloWorkspace: boolean;
  deletedPrivateDocs?: Array<Record<string, unknown> | undefined>;
  remainingDocs?: Array<Record<string, unknown> | undefined>;
}): Promise<{ mode: 'prefix' | 'refcounted' | 'none'; deletedPaths: string[] }> {
  const { bucket, householdId, isSoloWorkspace, deletedPrivateDocs = [], remainingDocs = [] } =
    params;
  if (!householdId) {
    return { mode: 'none', deletedPaths: [] };
  }

  if (isSoloWorkspace) {
    const prefix = `workspaces/${householdId}/`;
    await bucket.deleteFiles({ prefix });
    return { mode: 'prefix', deletedPaths: [prefix] };
  }

  const pathsToDelete = computeSharedWorkspaceDeletableStoragePaths({
    householdId,
    deletedPrivateDocs,
    remainingDocs,
  });

  const deletedPaths: string[] = [];
  for (const storagePath of pathsToDelete) {
    try {
      await bucket.file(storagePath).delete({ ignoreNotFound: true });
      deletedPaths.push(storagePath);
    } catch (err) {
      console.warn(`Failed to delete Storage attachment ${storagePath}:`, err);
    }
  }

  return { mode: 'refcounted', deletedPaths };
}
