export interface MinimalListDoc {
  id: string;
  householdId?: string;
  ownerId?: string;
  name?: string;
  isPrivate?: boolean;
  order?: number;
}

/**
 * Selects the household's fallback non-private list ID for re-homing orphaned tasks
 * after a list is deleted (D2). Prefers a non-private list named "General" (case-insensitive),
 * otherwise the first remaining non-private list. Returns null if no non-private list exists.
 */
export function selectFallbackSharedListId(
  remainingLists: MinimalListDoc[],
  deletedListId: string
): string | null {
  const candidates = remainingLists.filter(
    (l) => l.id !== deletedListId && l.isPrivate !== true
  );
  if (candidates.length === 0) return null;

  const general = candidates.find(
    (l) => typeof l.name === 'string' && l.name.trim().toLowerCase() === 'general'
  );
  if (general) return general.id;

  const sorted = [...candidates].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return sorted[0].id;
}

/**
 * Builds an on-demand non-private "General" list document when a household has
 * no remaining non-private list to re-home orphaned tasks into (D2).
 */
export function buildFallbackGeneralListDoc(params: {
  listId: string;
  householdId: string;
  ownerId: string;
}): Record<string, unknown> {
  return {
    id: params.listId,
    householdId: params.householdId,
    ownerId: params.ownerId || 'system',
    name: 'General',
    description: 'Default workspace task list',
    icon: 'inbox',
    color: '#1a73e8',
    isPrivate: false,
    defaultSort: 'bandwidth_desc',
    defaultGroup: 'none',
    order: 0,
  };
}
