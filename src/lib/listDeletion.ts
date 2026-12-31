import { Task, TaskList } from '../types/models';

export interface ListDeletionPlan {
  error?: string;
  targetList?: TaskList;
  fallbackList?: TaskList;
  createdFallbackList?: TaskList;
  tasksToDelete: Task[];
  tasksToMove: Task[];
}

/**
 * Pure planner for `deleteList` (D2):
 * - When `taskAction === 'delete'`, ONLY deletes tasks where
 *   `ownerId === currentUserUid && assigneeId === currentUserUid`.
 *   All other visible tasks in the deleted list (shared tasks owned by or
 *   assigned to another member) are safely moved to a non-private fallback list.
 * - Never leaves a task with an empty or null `listId`; if no non-private
 *   fallback list exists when moving shared/cross-member tasks, creates a
 *   non-private `'General'` list on demand.
 */
export function planListDeletion(params: {
  listId: string;
  allLists: TaskList[];
  visibleLists: TaskList[];
  allTasks: Task[];
  currentUserUid: string;
  activeHouseholdId: string;
  taskAction: 'move' | 'delete';
  targetListId?: string;
  makeListId: () => string;
}): ListDeletionPlan {
  const {
    listId,
    allLists,
    visibleLists,
    allTasks,
    currentUserUid,
    activeHouseholdId,
    taskAction,
    targetListId,
    makeListId,
  } = params;

  const targetList = allLists.find((l) => l.id === listId);
  if (!targetList) {
    return { tasksToDelete: [], tasksToMove: [] };
  }

  const otherLists = visibleLists.filter((l) => l.id !== listId);
  if (otherLists.length === 0) {
    return {
      error: 'You must keep at least one task list',
      tasksToDelete: [],
      tasksToMove: [],
    };
  }

  const otherSharedLists = otherLists.filter((l) => !l.isPrivate);
  const isSharedList = !targetList.isPrivate;
  if (isSharedList && otherSharedLists.length === 0) {
    return {
      error: 'You must keep at least one shared task list',
      tasksToDelete: [],
      tasksToMove: [],
    };
  }

  const affectedTasks = allTasks.filter((t) => t.listId === listId);
  const tasksToDelete =
    taskAction === 'delete'
      ? affectedTasks.filter(
          (t) => t.ownerId === currentUserUid && t.assigneeId === currentUserUid
        )
      : [];
  const deleteIds = new Set(tasksToDelete.map((t) => t.id));
  const tasksToMove = affectedTasks.filter((t) => !deleteIds.has(t.id));

  const needsSharedFallback =
    isSharedList ||
    tasksToMove.some(
      (t) => !t.isPrivate || t.ownerId !== currentUserUid || t.assigneeId !== currentUserUid
    );

  const eligibleFallbacks = needsSharedFallback ? otherSharedLists : otherLists;

  let fallbackList: TaskList | undefined =
    (targetListId ? eligibleFallbacks.find((l) => l.id === targetListId) : undefined) ||
    eligibleFallbacks.find((l) => !l.isPrivate && l.name.trim().toLowerCase() === 'general') ||
    eligibleFallbacks.find((l) => !l.isPrivate) ||
    eligibleFallbacks[0];

  let createdFallbackList: TaskList | undefined;
  if (!fallbackList && tasksToMove.length > 0) {
    createdFallbackList = {
      id: makeListId(),
      householdId: activeHouseholdId,
      ownerId: currentUserUid,
      name: 'General',
      description: 'Default workspace task list',
      icon: 'inbox',
      color: '#1a73e8',
      isPrivate: false,
      defaultSort: 'bandwidth_desc',
      defaultGroup: 'none',
      order: allLists.length,
    };
    fallbackList = createdFallbackList;
  }

  return {
    targetList,
    fallbackList,
    createdFallbackList,
    tasksToDelete,
    tasksToMove,
  };
}
