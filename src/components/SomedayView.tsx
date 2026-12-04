import React, { useMemo, useState } from 'react';
import { ComplexityLevel, ListSortMode, Task, TaskPriority } from '../types/models';
import { useAppStore } from '../data/store';
import { isActionableTask } from '../lib/bandwidth';
import { sortTasks, SORT_MODE_OPTIONS } from '../lib/taskSorting';
import { CollapsibleListTaskGroups } from './CollapsibleListTaskGroups';
import { QuickAddBar } from './QuickAddBar';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface SomedayViewProps {
  onEditTask: (task: Task) => void;
  onOpenNewTask: (prefill?: {
    title?: string;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    priority?: TaskPriority;
    assigneeId?: string;
    assigneeIds?: string[];
    listId?: string;
    scheduledDate?: string | null;
    isSomeday?: boolean;
  }) => void;
}

export const SomedayView: React.FC<SomedayViewProps> = ({ onEditTask, onOpenNewTask }) => {
  const { currentUser, visibleTasks, visibleLists, updateDashboardSettings } = useAppStore();
  const [search, setSearch] = useState('');

  const sortBy: ListSortMode = currentUser.dashboard.defaultTaskSort ?? 'priority_desc';
  const groupByList = Boolean(currentUser.dashboard.groupTasksByList);

  const somedayTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const listNameMap = new Map(visibleLists.map((l) => [l.id, l.name]));

    const filtered = visibleTasks.filter((t) => {
      if (t.status !== 'todo' || !t.isSomeday) return false;
      if (t.assigneeId === currentUser.uid && !isActionableTask(t)) return false;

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
  }, [visibleTasks, visibleLists, search, sortBy, currentUser]);

  return (
    <div className="content-container">
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 42,
                height: 42,
                borderRadius: 14,
                background: 'var(--md-secondary-container)',
                color: 'var(--md-on-secondary-container)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="cloud_queue" size={22} filled />
            </span>
            <div>
              <h2 style={{ fontSize: 19 }}>Someday ({somedayTasks.length})</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                Ideas and low-urgency tasks parked out of Today, Overdue, and daily Bandwidth until you&apos;re ready.
              </div>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-tonal btn-sm"
            onClick={() => onOpenNewTask({ scheduledDate: null, isSomeday: true })}
          >
            <Icon name="add" size={16} />
            New Someday Task
          </button>
        </div>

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
              placeholder="Filter someday tasks…"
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
            <Icon name="view_agenda" size={15} />
            Group by List
          </button>

          <select
            className="m3-select"
            aria-label="Sort someday tasks"
            style={{ width: 'auto', padding: '7px 10px', fontSize: 12.5 }}
            value={sortBy}
            onChange={(e) =>
              updateDashboardSettings({ defaultTaskSort: e.target.value as ListSortMode })
            }
          >
            {SORT_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                Sort: {opt.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <QuickAddBar
        defaultDate={null}
        defaultSomeday
        placeholder="Park a Someday task… (e.g. Organize garage 2h low)"
        onOpenFullEditor={(prefill) =>
          onOpenNewTask({ ...prefill, scheduledDate: null, isSomeday: true })
        }
      />

      {somedayTasks.length === 0 ? (
        <div className="m3-card" style={{ textAlign: 'center', padding: 32 }}>
          <Icon name="cloud_queue" size={34} style={{ color: 'var(--md-on-surface-variant)', opacity: 0.65 }} />
          <div style={{ fontWeight: 700, marginTop: 8 }}>Your Someday list is clear</div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            Add a task here (or type &ldquo;someday&rdquo; in Quick Add) to save ideas without cluttering Today.
          </div>
        </div>
      ) : groupByList ? (
        <CollapsibleListTaskGroups
          viewKey="someday"
          tasks={somedayTasks}
          lists={visibleLists}
          onEditTask={onEditTask}
          showDateBadge={false}
        />
      ) : (
        <div className="task-list-stack">
          {somedayTasks.map((t) => (
            <TaskCard key={t.id} task={t} onEdit={onEditTask} showDateBadge={false} />
          ))}
        </div>
      )}
    </div>
  );
};
