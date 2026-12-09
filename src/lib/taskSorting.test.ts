import { describe, it, expect } from 'vitest';
import { Task, TaskList } from '../types/models';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';
import {
  applyManualTaskOrder,
  getPriorityRank,
  reorderTaskIds,
  sortTaskLists,
  sortTasks,
} from './taskSorting';

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || 't1',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'u1',
    assigneeId: 'u1',
    title: overrides.title || 'Task',
    notes: '',
    tagIds: [],
    subtasks: [],
    status: 'todo',
    scheduledDate: 'scheduledDate' in overrides ? overrides.scheduledDate ?? null : '2026-12-03',
    scheduledTime: overrides.scheduledTime ?? null,
    durationMinutes: overrides.durationMinutes ?? 30,
    complexity: overrides.complexity ?? 'medium',
    priority: overrides.priority ?? 'none',
    bandwidthOverridePct: overrides.bandwidthOverridePct ?? null,
    actualBandwidthPct: null,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: null,
    gmailSource: null,
    completedAt: null,
    createdAt: overrides.createdAt || '2026-12-01T10:00:00.000Z',
    updatedAt: overrides.updatedAt || '2026-12-01T10:00:00.000Z',
  };
}

describe('taskSorting', () => {
  it('ranks priorities from none (0) to high (3)', () => {
    expect(getPriorityRank('none')).toBe(0);
    expect(getPriorityRank('low')).toBe(1);
    expect(getPriorityRank('medium')).toBe(2);
    expect(getPriorityRank('high')).toBe(3);
  });

  it('sorts by priority_desc with date/time tie-breakers', () => {
    const tasks = [
      makeTask({ id: 'low', priority: 'low', scheduledTime: '08:00' }),
      makeTask({ id: 'high-late', priority: 'high', scheduledTime: '15:00' }),
      makeTask({ id: 'none', priority: 'none' }),
      makeTask({ id: 'high-early', priority: 'high', scheduledTime: '09:00' }),
      makeTask({ id: 'med', priority: 'medium' }),
    ];

    const sorted = sortTasks(tasks, 'priority_desc', DEFAULT_BANDWIDTH_SETTINGS);
    expect(sorted.map((t) => t.id)).toEqual(['high-early', 'high-late', 'med', 'low', 'none']);
  });

  it('sorts by due_asc placing unscheduled tasks last', () => {
    const tasks = [
      makeTask({ id: 'unsched', scheduledDate: null }),
      makeTask({ id: 'later', scheduledDate: '2026-12-05' }),
      makeTask({ id: 'sooner', scheduledDate: '2026-12-03' }),
    ];

    const sorted = sortTasks(tasks, 'due_asc', DEFAULT_BANDWIDTH_SETTINGS);
    expect(sorted.map((t) => t.id)).toEqual(['sooner', 'later', 'unsched']);
  });

  it('sorts by bandwidth_desc', () => {
    const tasks = [
      makeTask({ id: 'small', bandwidthOverridePct: 10 }),
      makeTask({ id: 'big', bandwidthOverridePct: 40 }),
      makeTask({ id: 'mid', bandwidthOverridePct: 20 }),
    ];

    const sorted = sortTasks(tasks, 'bandwidth_desc', DEFAULT_BANDWIDTH_SETTINGS);
    expect(sorted.map((t) => t.id)).toEqual(['big', 'mid', 'small']);
  });

  it('sorts favorite task lists first while preserving order within each group', () => {
    const base: Omit<TaskList, 'id' | 'name' | 'order' | 'isFavorite'> = {
      householdId: 'hh-1',
      icon: 'checklist',
      color: '#1a73e8',
      isPrivate: false,
      ownerId: 'u1',
      defaultSort: 'time_asc',
      defaultGroup: 'none',
    };
    const lists: TaskList[] = [
      { ...base, id: 'l1', name: 'General', order: 0, isFavorite: false },
      { ...base, id: 'l2', name: 'Groceries', order: 1, isFavorite: true },
      { ...base, id: 'l3', name: 'Home', order: 2 },
      { ...base, id: 'l4', name: 'Urgent', order: 3, isFavorite: true },
    ];

    const sorted = sortTaskLists(lists);
    expect(sorted.map((l) => l.id)).toEqual(['l2', 'l4', 'l1', 'l3']);
  });

  it('applies manual task order and preserves fallback order for newly added tasks', () => {
    const tasks = [
      makeTask({ id: 'a', title: 'Alpha' }),
      makeTask({ id: 'b', title: 'Beta' }),
      makeTask({ id: 'c', title: 'Gamma' }),
      makeTask({ id: 'd', title: 'Delta' }),
    ];

    const ordered = applyManualTaskOrder(tasks, ['c', 'a']);
    expect(ordered.map((t) => t.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('reorders task IDs cleanly when dragging up or down', () => {
    expect(reorderTaskIds(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(reorderTaskIds(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderTaskIds(['a', 'b', 'c'], 'b', 'b')).toEqual(['a', 'b', 'c']);
  });
});
