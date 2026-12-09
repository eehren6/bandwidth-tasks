import React, { useMemo, useState } from 'react';
import { Task, TaskList } from '../types/models';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface CollapsibleListTaskGroupsProps {
  viewKey: 'today' | 'today_overdue' | 'all_tasks' | 'someday';
  tasks: Task[];
  lists: TaskList[];
  onEditTask: (task: Task) => void;
  showDateBadge?: boolean;
  todayStr?: string;
  renderTask?: (task: Task) => React.ReactNode;
}

interface ListGroupBucket {
  id: string;
  name: string;
  icon: string;
  color: string;
  tasks: Task[];
}

function readCollapsedState(storageKey: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export const CollapsibleListTaskGroups: React.FC<CollapsibleListTaskGroupsProps> = ({
  viewKey,
  tasks,
  lists,
  onEditTask,
  showDateBadge = false,
  todayStr,
  renderTask,
}) => {
  const storageKey = `bandwidth_collapsed_lists_${viewKey}`;
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>(() =>
    readCollapsedState(storageKey)
  );

  const toggleGroup = (groupId: string) => {
    setCollapsedMap((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] };
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const groups = useMemo<ListGroupBucket[]>(() => {
    const byListId = new Map<string, Task[]>();
    for (const t of tasks) {
      const key = t.listId || '__other__';
      const arr = byListId.get(key) || [];
      arr.push(t);
      byListId.set(key, arr);
    }

    const orderedLists = [...lists].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const result: ListGroupBucket[] = [];
    const seen = new Set<string>();

    for (const list of orderedLists) {
      const bucketTasks = byListId.get(list.id);
      if (bucketTasks && bucketTasks.length > 0) {
        result.push({
          id: list.id,
          name: list.name,
          icon: list.icon || 'list',
          color: list.color || 'var(--md-primary)',
          tasks: bucketTasks,
        });
        seen.add(list.id);
      }
    }

    // Any remaining tasks whose list isn't in visibleLists
    const orphanTasks: Task[] = [];
    for (const [key, bucketTasks] of byListId.entries()) {
      if (!seen.has(key)) {
        orphanTasks.push(...bucketTasks);
      }
    }
    if (orphanTasks.length > 0) {
      result.push({
        id: '__other__',
        name: 'Other Tasks',
        icon: 'inbox',
        color: 'var(--md-on-surface-variant)',
        tasks: orphanTasks,
      });
    }

    return result;
  }, [tasks, lists]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {groups.map((group) => {
        const isCollapsed = Boolean(collapsedMap[group.id]);
        return (
          <div
            key={group.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => toggleGroup(group.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                width: '100%',
                padding: '8px 12px',
                borderRadius: 12,
                border: '1px solid var(--md-outline-variant)',
                background: 'var(--md-surface-container-low)',
                color: 'var(--md-on-surface)',
                cursor: 'pointer',
                fontFamily: 'inherit',
                textAlign: 'left',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: group.color,
                    flexShrink: 0,
                  }}
                />
                <Icon name={group.icon} size={17} style={{ color: group.color, flexShrink: 0 }} />
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 13.5,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {group.name}
                </span>
                <span
                  className="meta-badge"
                  style={{ fontSize: 11, padding: '1px 7px', fontWeight: 700 }}
                >
                  {group.tasks.length}
                </span>
              </span>
              <Icon
                name={isCollapsed ? 'chevron_right' : 'expand_more'}
                size={18}
                style={{ color: 'var(--md-on-surface-variant)', flexShrink: 0 }}
              />
            </button>

            {!isCollapsed && (
              <div className="task-list-stack">
                {group.tasks.map((task) =>
                  renderTask ? (
                    <React.Fragment key={task.id}>{renderTask(task)}</React.Fragment>
                  ) : (
                    <TaskCard
                      key={task.id}
                      task={task}
                      onEdit={onEditTask}
                      showListBadge={false}
                      showDateBadge={showDateBadge}
                      highlightOverdue={Boolean(
                        todayStr && task.scheduledDate && task.scheduledDate < todayStr
                      )}
                    />
                  )
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
