import React, { useMemo, useState } from 'react';
import {
  ComplexityLevel,
  ListGroupMode,
  ListSortMode,
  Task,
  TaskList,
} from '../types/models';
import { useAppStore } from '../data/store';
import { COMPLEXITY_META, getEffectiveTaskBandwidth } from '../lib/bandwidth';
import { QuickAddBar } from './QuickAddBar';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface ListViewProps {
  list: TaskList;
  onEditTask: (task: Task) => void;
  onOpenNewTask: (prefill?: {
    title?: string;
    durationMinutes?: number | null;
    complexity?: ComplexityLevel | null;
    assigneeId?: string;
    listId?: string;
    scheduledDate?: string | null;
  }) => void;
  onDeletedList: () => void;
}

const LIST_ICONS = [
  'home',
  'shopping_cart',
  'receipt_long',
  'lock',
  'work',
  'fitness_center',
  'flight',
  'pets',
  'auto_awesome',
  'restaurant',
  'build',
  'school',
];

const LIST_COLORS = [
  '#1a73e8',
  '#006a6a',
  '#1e6e3e',
  '#6750a4',
  '#b3472a',
  '#9c3b65',
  '#8d6000',
  '#3b5ba9',
];

export const ListView: React.FC<ListViewProps> = ({
  list,
  onEditTask,
  onOpenNewTask,
  onDeletedList,
}) => {
  const { currentUser, allMembers, visibleTasks, tags, updateList, deleteList } = useAppStore();
  const [editingList, setEditingList] = useState(false);
  const [nameDraft, setNameDraft] = useState(list.name);
  const [descDraft, setDescDraft] = useState(list.description || '');
  const [iconDraft, setIconDraft] = useState(list.icon);
  const [colorDraft, setColorDraft] = useState(list.color);
  const [privateDraft, setPrivateDraft] = useState(list.isPrivate);
  const [showCompleted, setShowCompleted] = useState(false);

  const listTasks = useMemo(
    () => visibleTasks.filter((t) => t.listId === list.id),
    [visibleTasks, list.id]
  );

  const sortTasks = (items: Task[]): Task[] => {
    const copy = [...items];
    switch (list.defaultSort) {
      case 'bandwidth_desc':
        return copy.sort(
          (a, b) =>
            getEffectiveTaskBandwidth(b, currentUser.bandwidth) -
            getEffectiveTaskBandwidth(a, currentUser.bandwidth)
        );
      case 'time_asc':
        return copy.sort((a, b) =>
          `${a.scheduledDate || '9999'} ${a.scheduledTime || '99:99'}`.localeCompare(
            `${b.scheduledDate || '9999'} ${b.scheduledTime || '99:99'}`
          )
        );
      case 'title_asc':
        return copy.sort((a, b) => a.title.localeCompare(b.title));
      case 'created_desc':
      default:
        return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
  };

  const activeTasks = sortTasks(listTasks.filter((t) => t.status === 'todo'));
  const completedTasks = sortTasks(listTasks.filter((t) => t.status === 'done'));

  const groupedActive = useMemo(() => {
    if (list.defaultGroup === 'none') {
      return [{ key: 'all', label: '', tasks: activeTasks }];
    }
    const buckets = new Map<string, { label: string; tasks: Task[] }>();
    for (const task of activeTasks) {
      let key = 'other';
      let label = 'Other';
      if (list.defaultGroup === 'assignee') {
        const m = allMembers.find((u) => u.uid === task.assigneeId);
        key = task.assigneeId;
        label = m ? m.displayName : 'Unassigned';
      } else if (list.defaultGroup === 'complexity') {
        key = task.complexity || 'unset';
        label = task.complexity ? COMPLEXITY_META[task.complexity].label : 'Default (10%)';
      } else if (list.defaultGroup === 'tag') {
        const firstTag = tags.find((tg) => task.tagIds.includes(tg.id));
        key = firstTag?.id || 'untagged';
        label = firstTag ? `#${firstTag.name}` : 'Untagged';
      }
      if (!buckets.has(key)) buckets.set(key, { label, tasks: [] });
      buckets.get(key)!.tasks.push(task);
    }
    return Array.from(buckets.entries()).map(([key, val]) => ({ key, ...val }));
  }, [activeTasks, list.defaultGroup, allMembers, tags]);

  const openCustomizer = () => {
    setNameDraft(list.name);
    setDescDraft(list.description || '');
    setIconDraft(list.icon);
    setColorDraft(list.color);
    setPrivateDraft(list.isPrivate);
    setEditingList((v) => !v);
  };

  const saveListEdits = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameDraft.trim()) return;
    updateList(list.id, {
      name: nameDraft.trim(),
      description: descDraft.trim() || undefined,
      icon: iconDraft,
      color: colorDraft,
      isPrivate: privateDraft,
    });
    setEditingList(false);
  };

  return (
    <div className="content-container">
      {/* List Header Card */}
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: `${list.color}20`,
                color: list.color,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name={list.icon} size={24} filled />
            </span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ fontSize: 20 }}>{list.name}</h2>
                {list.isPrivate && (
                  <span className="meta-badge private">
                    <Icon name="lock" size={12} />
                    Private
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
                {list.description ? `${list.description} · ` : ''}
                {activeTasks.length} active • {completedTasks.length} completed
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <select
              className="m3-select"
              style={{ width: 'auto', padding: '6px 10px', fontSize: 12.5 }}
              value={list.defaultSort}
              onChange={(e) => updateList(list.id, { defaultSort: e.target.value as ListSortMode })}
              title="Sort tasks in this list"
            >
              <option value="bandwidth_desc">Sort: Highest Bandwidth</option>
              <option value="time_asc">Sort: Schedule</option>
              <option value="created_desc">Sort: Newest</option>
              <option value="title_asc">Sort: A–Z</option>
            </select>

            <select
              className="m3-select"
              style={{ width: 'auto', padding: '6px 10px', fontSize: 12.5 }}
              value={list.defaultGroup}
              onChange={(e) => updateList(list.id, { defaultGroup: e.target.value as ListGroupMode })}
              title="Group tasks in this list"
            >
              <option value="none">Group: None</option>
              <option value="assignee">Group: Person</option>
              <option value="complexity">Group: Complexity</option>
              <option value="tag">Group: Tag</option>
            </select>

            <button type="button" className="btn btn-outlined btn-sm" onClick={openCustomizer}>
              <Icon name="palette" size={16} />
              Customize
            </button>
          </div>
        </div>

        {/* Inline List Customizer */}
        {editingList && (
          <form
            onSubmit={saveListEdits}
            style={{
              borderTop: '1px solid var(--md-outline-variant)',
              paddingTop: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div className="grid-2">
              <div className="field-group">
                <label className="field-label">List Name</label>
                <input
                  type="text"
                  className="m3-input"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label">Description (optional)</label>
                <input
                  type="text"
                  className="m3-input"
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  placeholder="What belongs in this list?"
                />
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">Accent Color</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingTop: 4 }}>
                {LIST_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setColorDraft(hex)}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      background: hex,
                      border: colorDraft === hex ? '3px solid var(--md-on-surface)' : '2px solid transparent',
                    }}
                  />
                ))}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">Icon</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {LIST_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    className={`chip ${iconDraft === ic ? 'selected' : ''}`}
                    onClick={() => setIconDraft(ic)}
                  >
                    <Icon name={ic} size={18} />
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={privateDraft}
                  onChange={(e) => setPrivateDraft(e.target.checked)}
                />
                Private list (only visible to {currentUser.displayName})
              </label>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-danger-text btn-sm"
                  onClick={() => {
                    deleteList(list.id);
                    onDeletedList();
                  }}
                >
                  Delete List
                </button>
                <button type="button" className="btn btn-text btn-sm" onClick={() => setEditingList(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-filled btn-sm">
                  Save List
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      <QuickAddBar
        defaultListId={list.id}
        onOpenFullEditor={(prefill) => onOpenNewTask({ ...prefill, listId: list.id })}
      />

      {/* Active Tasks */}
      {activeTasks.length === 0 ? (
        <div className="m3-card" style={{ textAlign: 'center', padding: 28 }}>
          <div style={{ fontWeight: 600 }}>No active tasks in {list.name}</div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
            Use the quick-add bar above to create one.
          </div>
        </div>
      ) : (
        groupedActive.map((group) => (
          <section key={group.key}>
            {group.label && (
              <div className="section-header">
                <h3 className="section-title">{group.label} ({group.tasks.length})</h3>
              </div>
            )}
            <div className="task-list-stack">
              {group.tasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEditTask} showListBadge={false} showDateBadge />
              ))}
            </div>
          </section>
        ))
      )}

      {/* Completed Collapsible */}
      {completedTasks.length > 0 && (
        <section>
          <button
            type="button"
            className="btn btn-text"
            style={{ paddingLeft: 4 }}
            onClick={() => setShowCompleted((v) => !v)}
          >
            <Icon name={showCompleted ? 'expand_less' : 'expand_more'} size={18} />
            Completed ({completedTasks.length})
          </button>
          {showCompleted && (
            <div className="task-list-stack" style={{ marginTop: 8 }}>
              {completedTasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEditTask} showListBadge={false} showDateBadge />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
