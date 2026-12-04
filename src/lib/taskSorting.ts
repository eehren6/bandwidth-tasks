import { BandwidthSettings, ListSortMode, Task, TaskList, TaskPriority } from '../types/models';
import { getEffectiveTaskBandwidth } from './bandwidth';

export const PRIORITY_ORDER: TaskPriority[] = ['none', 'low', 'medium', 'high'];

export const PRIORITY_META: Record<
  TaskPriority,
  { label: string; shortLabel: string; rank: number; color: string; bg: string }
> = {
  none: {
    label: 'None',
    shortLabel: 'None',
    rank: 0,
    color: 'var(--md-on-surface-variant)',
    bg: 'var(--md-surface-container-high)',
  },
  low: {
    label: 'Low',
    shortLabel: 'Low',
    rank: 1,
    color: '#1a73e8',
    bg: 'rgba(26, 115, 232, 0.14)',
  },
  medium: {
    label: 'Medium',
    shortLabel: 'Med',
    rank: 2,
    color: '#d97706',
    bg: 'rgba(217, 119, 6, 0.16)',
  },
  high: {
    label: 'High',
    shortLabel: 'High',
    rank: 3,
    color: '#d93025',
    bg: 'rgba(217, 48, 37, 0.15)',
  },
};

export const SORT_MODE_OPTIONS: Array<{ value: ListSortMode; label: string }> = [
  { value: 'priority_desc', label: 'Priority (High → Low)' },
  { value: 'time_asc', label: 'Time (Earliest)' },
  { value: 'due_asc', label: 'Due Date (Soonest)' },
  { value: 'bandwidth_desc', label: 'Bandwidth (High → Low)' },
  { value: 'title_asc', label: 'Title (A → Z)' },
  { value: 'created_desc', label: 'Newest First' },
];

export function getTaskPriority(task: Pick<Task, 'priority'>): TaskPriority {
  const p = task.priority;
  if (p === 'low' || p === 'medium' || p === 'high') return p;
  return 'none';
}

export function getPriorityRank(priority?: TaskPriority | null): number {
  if (!priority) return 0;
  return PRIORITY_META[priority]?.rank ?? 0;
}

export function sortTasks(
  tasks: Task[],
  sortMode: ListSortMode,
  bandwidthSettings: BandwidthSettings
): Task[] {
  const copy = [...tasks];
  copy.sort((a, b) => {
    if (sortMode === 'priority_desc') {
      const diff = getPriorityRank(b.priority) - getPriorityRank(a.priority);
      if (diff !== 0) return diff;
      const dateA = a.scheduledDate || '9999-99-99';
      const dateB = b.scheduledDate || '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const timeA = a.scheduledTime || '99:99';
      const timeB = b.scheduledTime || '99:99';
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      return getEffectiveTaskBandwidth(b, bandwidthSettings) - getEffectiveTaskBandwidth(a, bandwidthSettings);
    }

    if (sortMode === 'bandwidth_desc') {
      const diff =
        getEffectiveTaskBandwidth(b, bandwidthSettings) -
        getEffectiveTaskBandwidth(a, bandwidthSettings);
      if (diff !== 0) return diff;
      return getPriorityRank(b.priority) - getPriorityRank(a.priority);
    }

    if (sortMode === 'time_asc') {
      const timeA = a.scheduledTime || '99:99';
      const timeB = b.scheduledTime || '99:99';
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      const pDiff = getPriorityRank(b.priority) - getPriorityRank(a.priority);
      if (pDiff !== 0) return pDiff;
      return getEffectiveTaskBandwidth(b, bandwidthSettings) - getEffectiveTaskBandwidth(a, bandwidthSettings);
    }

    if (sortMode === 'due_asc') {
      const dateA = a.scheduledDate || '9999-99-99';
      const dateB = b.scheduledDate || '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const timeA = a.scheduledTime || '99:99';
      const timeB = b.scheduledTime || '99:99';
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      return getPriorityRank(b.priority) - getPriorityRank(a.priority);
    }

    if (sortMode === 'title_asc') {
      return a.title.localeCompare(b.title);
    }

    // created_desc
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  return copy;
}

/**
 * Sorts task lists so favorites appear first, followed by manual `order` and name.
 */
export function sortTaskLists(lists: TaskList[]): TaskList[] {
  return [...lists].sort((a, b) => {
    const favDiff = Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite));
    if (favDiff !== 0) return favDiff;
    const orderDiff = (a.order ?? 0) - (b.order ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return a.name.localeCompare(b.name);
  });
}
