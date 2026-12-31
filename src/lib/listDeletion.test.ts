import { describe, expect, it } from 'vitest';
import { planListDeletion } from './listDeletion';
import { Task, TaskList } from '../types/models';

function makeList(overrides: Partial<TaskList> & { id: string; name: string }): TaskList {
  return {
    householdId: 'hh-1',
    ownerId: 'u-alice',
    description: '',
    icon: 'checklist',
    color: '#1a73e8',
    isPrivate: false,
    defaultSort: 'bandwidth_desc',
    defaultGroup: 'none',
    order: 0,
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> & { id: string; listId: string }): Task {
  return {
    householdId: 'hh-1',
    isPrivate: false,
    ownerId: 'u-alice',
    assigneeId: 'u-alice',
    title: overrides.id,
    notes: '',
    tagIds: [],
    subtasks: [],
    status: 'todo',
    scheduledDate: '2026-12-30',
    scheduledTime: null,
    durationMinutes: 30,
    complexity: 'medium',
    bandwidthOverridePct: null,
    actualBandwidthPct: null,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: null,
    gmailSource: null,
    completedAt: null,
    createdAt: '2026-12-30T08:00:00.000Z',
    updatedAt: '2026-12-30T08:00:00.000Z',
    ...overrides,
  };
}

describe('planListDeletion (D2)', () => {
  it('deletes only tasks where ownerId === me && assigneeId === me, moving all other tasks to fallback', () => {
    const general = makeList({ id: 'list-general', name: 'General', isPrivate: false });
    const chores = makeList({ id: 'list-chores', name: 'Chores', isPrivate: false });

    const ownTask = makeTask({
      id: 't-own',
      listId: 'list-chores',
      ownerId: 'u-alice',
      assigneeId: 'u-alice',
    });
    const assignedToBob = makeTask({
      id: 't-assigned-bob',
      listId: 'list-chores',
      ownerId: 'u-alice',
      assigneeId: 'u-bob',
    });
    const ownedByBob = makeTask({
      id: 't-owned-bob',
      listId: 'list-chores',
      ownerId: 'u-bob',
      assigneeId: 'u-alice',
    });
    const bobSelfTask = makeTask({
      id: 't-bob-self',
      listId: 'list-chores',
      ownerId: 'u-bob',
      assigneeId: 'u-bob',
    });

    const plan = planListDeletion({
      listId: 'list-chores',
      allLists: [general, chores],
      visibleLists: [general, chores],
      allTasks: [ownTask, assignedToBob, ownedByBob, bobSelfTask],
      currentUserUid: 'u-alice',
      activeHouseholdId: 'hh-1',
      taskAction: 'delete',
      makeListId: () => 'list-created',
    });

    expect(plan.error).toBeUndefined();
    expect(plan.fallbackList?.id).toBe('list-general');
    expect(plan.tasksToDelete.map((t) => t.id)).toEqual(['t-own']);
    expect(plan.tasksToMove.map((t) => t.id).sort()).toEqual([
      't-assigned-bob',
      't-bob-self',
      't-owned-bob',
    ]);
  });

  it('refuses to delete the last remaining shared list', () => {
    const onlyShared = makeList({ id: 'list-shared', name: 'Shared', isPrivate: false });
    const privateList = makeList({ id: 'list-priv', name: 'My Private', isPrivate: true });

    const plan = planListDeletion({
      listId: 'list-shared',
      allLists: [onlyShared, privateList],
      visibleLists: [onlyShared, privateList],
      allTasks: [],
      currentUserUid: 'u-alice',
      activeHouseholdId: 'hh-1',
      taskAction: 'move',
      makeListId: () => 'list-created',
    });

    expect(plan.error).toBe('You must keep at least one shared task list');
  });

  it('creates a non-private General list on demand when deleting a private list with a shared task and no shared list exists', () => {
    const priv1 = makeList({ id: 'list-p1', name: 'Private 1', isPrivate: true });
    const priv2 = makeList({ id: 'list-p2', name: 'Private 2', isPrivate: true });
    const sharedTask = makeTask({
      id: 't-shared',
      listId: 'list-p1',
      ownerId: 'u-alice',
      assigneeId: 'u-bob',
      isPrivate: false,
    });

    const plan = planListDeletion({
      listId: 'list-p1',
      allLists: [priv1, priv2],
      visibleLists: [priv1, priv2],
      allTasks: [sharedTask],
      currentUserUid: 'u-alice',
      activeHouseholdId: 'hh-1',
      taskAction: 'delete',
      makeListId: () => 'list-general-auto',
    });

    expect(plan.error).toBeUndefined();
    expect(plan.createdFallbackList?.id).toBe('list-general-auto');
    expect(plan.createdFallbackList?.name).toBe('General');
    expect(plan.createdFallbackList?.isPrivate).toBe(false);
    expect(plan.fallbackList?.id).toBe('list-general-auto');
    expect(plan.tasksToMove.map((t) => t.id)).toEqual(['t-shared']);
  });
});
