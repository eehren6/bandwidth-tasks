import React, { useMemo, useState } from 'react';
import { ComplexityLevel, ListSortMode, Task, TaskPriority } from '../types/models';
import { useAppStore } from '../data/store';
import { isActionableTask } from '../lib/bandwidth';
import { sortTasks, SORT_MODE_OPTIONS } from '../lib/taskSorting';
import { getTodayString } from '../lib/dateUtils';
import { CollapsibleListTaskGroups } from './CollapsibleListTaskGroups';
import { PendingAssignmentsBanner } from './PendingAssignmentsBanner';
import { QuickAddBar } from './QuickAddBar';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface AllTasksViewProps {
  onEditTask: (task: Task) => void;
  onOpenNewTask: (prefill?: {
    title?: string;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    priority?: TaskPriority;
    assigneeId?: string;
    listId?: string;
    scheduledDate?: string | null;
  }) => void;
}

type OpenFilter = 'mine' | 'all' | 'assigned_by_me' | 'overdue' | 'unscheduled';

export const AllTasksView: React.FC<AllTasksViewProps> = ({ onEditTask, onOpenNewTask }) => {
  const { currentUser, visibleTasks, visibleLists, updateDashboardSettings } = useAppStore();
  const [filter, setFilter] = useState<OpenFilter>('mine');
  const [search, setSearch] = useState('');

  const sortBy: ListSortMode = currentUser.dashboard.defaultTaskSort ?? 'due_asc';
  const groupByList = Boolean(currentUser.dashboard.groupTasksByList);
  const today = getTodayString();

  const openTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const listNameMap = new Map(visibleLists.map((l) => [l.id, l.name]));

    const filtered = visibleTasks.filter((t) => {
      if (t.status !== 'todo' || t.isSomeday) return false;
      // Incoming pending & declined tasks are surfaced in PendingAssignmentsBanner above
      if (t.archived) return false;
      if (t.assigneeId === currentUser.uid && !isActionableTask(t)) return false;

      if (filter === 'mine' && t.assigneeId !== currentUser.uid) return false;
      if (filter === 'assigned_by_me' && (t.ownerId !== currentUser.uid || t.assigneeId === currentUser.uid)) {
        return false;
      }
      if (filter === 'overdue' && (!t.scheduledDate || t.scheduledDate >= today || t.assigneeId !== currentUser.uid)) {
        return false;
      }
      if (filter === 'unscheduled' && (t.scheduledDate !== null || t.assigneeId !== currentUser.uid)) {
        return false;
      }

      if (q) {
        const listName = (listNameMap.get(t.listId) || '').toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.notes.toLowerCase().includes(q) ||
          listName.includes(q)
        );
      }
      return true;
    });

    return sortTasks(filtered, sortBy, currentUser.bandwidth);
  }, [visibleTasks, visibleLists, filter, sortBy, search, currentUser, today]);

  const myOpenCount = visibleTasks.filter(
    (t) => t.status === 'todo' && !t.isSomeday && t.assigneeId === currentUser.uid && isActionableTask(t)
  ).length;
  const overdueCount = visibleTasks.filter(
    (t) =>
      t.status === 'todo' &&
      t.assigneeId === currentUser.uid &&
      isActionableTask(t) &&
      t.scheduledDate !== null &&
      t.scheduledDate < today
  ).length;

  return (
    <div className="content-container">
      <PendingAssignmentsBanner onEditTask={onEditTask} />

      <QuickAddBar defaultDate={today} onOpenFullEditor={(prefill) => onOpenNewTask(prefill)} />

      {/* Filter & Sort Controls */}
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flex: 1,
              minWidth: 180,
              padding: '7px 12px',
              borderRadius: 9999,
              background: 'var(--md-surface-container-low)',
              border: '1px solid var(--md-outline-variant)',
            }}
          >
            <Icon name="search" size={18} style={{ color: 'var(--md-on-surface-variant)' }} />
            <input
              type="text"
              placeholder="Filter open tasks…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ border: 'none', background: 'transparent', outline: 'none', flex: 1, minWidth: 0, fontSize: 13.5 }}
            />
          </div>

          <button
            type="button"
            className={`chip ${groupByList ? 'selected' : ''}`}
            onClick={() => updateDashboardSettings({ groupTasksByList: !groupByList })}
            title="Toggle grouping tasks by List"
          >
            <Icon name="view_agenda" size={14} />
            By List
          </button>

          <select
            className="m3-select"
            aria-label="Sort open tasks"
            value={sortBy}
            onChange={(e) =>
              updateDashboardSettings({ defaultTaskSort: e.target.value as ListSortMode })
            }
            style={{ width: 'auto', padding: '7px 12px', fontSize: 12.5 }}
          >
            {SORT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Sort: {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`chip ${filter === 'mine' ? 'selected' : ''}`}
            onClick={() => setFilter('mine')}
          >
            My Open ({myOpenCount})
          </button>
          <button
            type="button"
            className={`chip ${filter === 'all' ? 'selected' : ''}`}
            onClick={() => setFilter('all')}
          >
            All Visible
          </button>
          <button
            type="button"
            className={`chip ${filter === 'assigned_by_me' ? 'selected' : ''}`}
            onClick={() => setFilter('assigned_by_me')}
          >
            Assigned to Others
          </button>
          <button
            type="button"
            className={`chip ${filter === 'overdue' ? 'selected' : ''}`}
            onClick={() => setFilter('overdue')}
          >
            Overdue{overdueCount > 0 ? ` (${overdueCount})` : ''}
          </button>
          <button
            type="button"
            className={`chip ${filter === 'unscheduled' ? 'selected' : ''}`}
            onClick={() => setFilter('unscheduled')}
          >
            Unscheduled
          </button>
        </div>
      </section>

      {/* Open Tasks List */}
      <section>
        <div className="section-header">
          <h3 className="section-title">
            <Icon name="checklist_rtl" size={20} style={{ color: 'var(--md-primary)' }} />
            Open Tasks ({openTasks.length})
          </h3>
        </div>

        {openTasks.length === 0 ? (
          <div className="m3-card" style={{ textAlign: 'center', padding: 32 }}>
            <Icon name="done_all" size={38} style={{ color: 'var(--md-primary)', marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: 16 }}>No open tasks in this view</div>
            <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
              Try another filter chip or add a new task above.
            </div>
          </div>
        ) : groupByList ? (
          <CollapsibleListTaskGroups
            viewKey="all_tasks"
            tasks={openTasks}
            lists={visibleLists}
            onEditTask={onEditTask}
            showDateBadge
            todayStr={today}
          />
        ) : (
          <div className="task-list-stack">
            {openTasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                onEdit={onEditTask}
                showDateBadge
                highlightOverdue={Boolean(task.scheduledDate && task.scheduledDate < today)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
