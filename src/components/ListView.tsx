import React, { useMemo, useState } from 'react';
import {
  ComplexityLevel,
  ListGroupMode,
  ListSortMode,
  Task,
  TaskList,
  TaskListDefaults,
  TaskPriority,
} from '../types/models';
import { useAppStore } from '../data/store';
import { COMPLEXITY_META } from '../lib/bandwidth';
import { sortTasks as sortTaskItems, SORT_MODE_OPTIONS } from '../lib/taskSorting';
import { LIST_COLORS, LIST_ICONS } from '../lib/listPalette';
import { normalizeTaskListDefaults } from '../lib/listDefaults';
import { ListDefaultsFields } from './ListDefaultsFields';
import { QuickAddBar } from './QuickAddBar';
import { TaskCard } from './TaskCard';
import { ModalDialog } from './ModalDialog';
import { Icon } from './Icon';

interface ListViewProps {
  list: TaskList;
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
    scheduledTime?: string | null;
    tagIds?: string[];
    bandwidthOverridePct?: number | null;
    isSomeday?: boolean;
  }) => void;
  onDeletedList: () => void;
}

export const ListView: React.FC<ListViewProps> = ({
  list,
  onEditTask,
  onOpenNewTask,
  onDeletedList,
}) => {
  const { currentUser, allMembers, visibleLists, visibleTasks, tags, updateList, deleteList } = useAppStore();
  const [editingList, setEditingList] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState(list.name);
  const [descDraft, setDescDraft] = useState(list.description || '');
  const [iconDraft, setIconDraft] = useState(list.icon);
  const [colorDraft, setColorDraft] = useState(list.color);
  const [privateDraft, setPrivateDraft] = useState(list.isPrivate);
  const [favoriteDraft, setFavoriteDraft] = useState(Boolean(list.isFavorite));
  const [defaultsDraft, setDefaultsDraft] = useState<TaskListDefaults | undefined>(list.defaults);
  const [showSomeday, setShowSomeday] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);

  const listTasks = useMemo(
    () => visibleTasks.filter((t) => t.listId === list.id),
    [visibleTasks, list.id]
  );

  const activeTasks = sortTaskItems(
    listTasks.filter((t) => t.status === 'todo' && !t.archived && !t.isSomeday),
    list.defaultSort,
    currentUser.bandwidth
  );
  const somedayTasks = sortTaskItems(
    listTasks.filter((t) => t.status === 'todo' && !t.archived && Boolean(t.isSomeday)),
    list.defaultSort,
    currentUser.bandwidth
  );
  const completedTasks = sortTaskItems(
    listTasks.filter((t) => t.status === 'done'),
    list.defaultSort,
    currentUser.bandwidth
  );
  const activeAssociatedCount = activeTasks.length + somedayTasks.length;
  const otherLists = useMemo(
    () => visibleLists.filter((l) => l.id !== list.id),
    [visibleLists, list.id]
  );
  const eligibleFallbackLists = useMemo(
    () => (list.isPrivate ? otherLists : otherLists.filter((l) => !l.isPrivate)),
    [list.isPrivate, otherLists]
  );
  const fallbackList = useMemo(
    () =>
      eligibleFallbackLists.find((l) => !l.isPrivate && l.name.trim().toLowerCase() === 'general') ||
      eligibleFallbackLists.find((l) => !l.isPrivate) ||
      eligibleFallbackLists[0],
    [eligibleFallbackLists]
  );
  const canDeleteList = eligibleFallbackLists.length > 0;
  const deleteDisabledReason = list.isPrivate
    ? 'You must keep at least one task list'
    : 'You must keep at least one shared task list';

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
    setFavoriteDraft(Boolean(list.isFavorite));
    setDefaultsDraft(list.defaults);
    setEditingList((v) => !v);
  };

  const saveListEdits = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameDraft.trim()) return;
    const cleanedDefaults = normalizeTaskListDefaults(
      privateDraft && defaultsDraft?.assigneeId
        ? { ...defaultsDraft, assigneeId: currentUser.uid }
        : defaultsDraft
    );
    updateList(list.id, {
      name: nameDraft.trim(),
      description: descDraft.trim() || undefined,
      icon: iconDraft,
      color: colorDraft,
      isPrivate: privateDraft,
      isFavorite: favoriteDraft,
      defaults: cleanedDefaults,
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
            <button
              type="button"
              className={`btn btn-sm ${list.isFavorite ? 'btn-tonal' : 'btn-outlined'}`}
              onClick={() => updateList(list.id, { isFavorite: !list.isFavorite })}
              aria-pressed={Boolean(list.isFavorite)}
              title={list.isFavorite ? 'Remove from Favorite Lists' : 'Pin to Favorite Lists'}
            >
              <Icon
                name="star"
                size={16}
                filled={Boolean(list.isFavorite)}
                style={{ color: list.isFavorite ? '#d97706' : undefined }}
              />
              {list.isFavorite ? 'Favorited' : 'Favorite'}
            </button>

            <select
              className="m3-select"
              style={{ width: 'auto', padding: '6px 10px', fontSize: 12.5 }}
              value={list.defaultSort}
              onChange={(e) => updateList(list.id, { defaultSort: e.target.value as ListSortMode })}
              title="Sort tasks in this list"
            >
              {SORT_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  Sort: {opt.label}
                </option>
              ))}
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

            <button
              type="button"
              className="btn btn-outlined btn-sm"
              style={{
                color: 'var(--md-error)',
                borderColor: 'color-mix(in srgb, var(--md-error) 45%, var(--md-outline-variant))',
              }}
              disabled={!canDeleteList}
              title={
                canDeleteList
                  ? `Delete "${list.name}" list`
                  : deleteDisabledReason
              }
              onClick={() => setConfirmDeleteOpen(true)}
            >
              <Icon name="delete" size={16} />
              Delete List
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

            <ListDefaultsFields
              value={defaultsDraft}
              onChange={setDefaultsDraft}
              isPrivate={privateDraft}
              currentUser={currentUser}
              allMembers={allMembers}
              tags={tags}
              idPrefix={`edit-list-${list.id}`}
            />

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={favoriteDraft}
                    onChange={(e) => setFavoriteDraft(e.target.checked)}
                  />
                  Favorite list (pin to the top of all task lists)
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={privateDraft}
                    onChange={(e) => setPrivateDraft(e.target.checked)}
                  />
                  Private list (only visible to {currentUser.displayName})
                </label>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-danger-text btn-sm"
                  disabled={!canDeleteList}
                  title={
                    canDeleteList
                      ? `Delete "${list.name}" list`
                      : 'You must keep at least one task list'
                  }
                  onClick={() => setConfirmDeleteOpen(true)}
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

      {/* Someday Collapsible */}
      {somedayTasks.length > 0 && (
        <section>
          <button
            type="button"
            className="btn btn-text"
            style={{ paddingLeft: 4 }}
            onClick={() => setShowSomeday((v) => !v)}
          >
            <Icon name={showSomeday ? 'expand_less' : 'expand_more'} size={18} />
            Someday ({somedayTasks.length})
          </button>
          {showSomeday && (
            <div className="task-list-stack" style={{ marginTop: 8 }}>
              {somedayTasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEditTask} showListBadge={false} showDateBadge={false} />
              ))}
            </div>
          )}
        </section>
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
      {/* Delete List Confirmation Dialog */}
      {confirmDeleteOpen && (
        <ModalDialog
          onClose={() => setConfirmDeleteOpen(false)}
          ariaLabel={`Delete list ${list.name}`}
          surfaceStyle={{ maxWidth: 440 }}
        >
          <div className="dialog-header">
            <h3 style={{ fontSize: 18, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="delete" size={20} style={{ color: 'var(--md-error)' }} />
              Delete &ldquo;{list.name}&rdquo;?
            </h3>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setConfirmDeleteOpen(false)}
              aria-label="Close delete list confirmation"
            >
              <Icon name="close" />
            </button>
          </div>

          <div className="dialog-body" style={{ gap: 12 }}>
            {activeAssociatedCount > 0 ? (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: 'var(--md-error-container)',
                  color: 'var(--md-on-error-container)',
                  fontSize: 13.5,
                  lineHeight: 1.45,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 8,
                }}
              >
                <Icon name="warning" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>
                    This list has {activeAssociatedCount} active{' '}
                    {activeAssociatedCount === 1 ? 'task' : 'tasks'}
                    {completedTasks.length > 0
                      ? ` (and ${completedTasks.length} completed)`
                      : ''}
                    .
                  </strong>{' '}
                  Choose whether to move {listTasks.length === 1 ? 'it' : 'them'} to{' '}
                  <strong>{fallbackList?.name || 'General'}</strong> or permanently delete{' '}
                  {listTasks.length === 1 ? 'it' : 'all tasks'} along with the list.
                </div>
              </div>
            ) : listTasks.length > 0 ? (
              <p style={{ fontSize: 14, color: 'var(--md-on-surface-variant)', lineHeight: 1.45 }}>
                This list has no active tasks, but has{' '}
                <strong>
                  {listTasks.length} completed/archived {listTasks.length === 1 ? 'task' : 'tasks'}
                </strong>
                . Would you like to move {listTasks.length === 1 ? 'it' : 'them'} to{' '}
                <strong>{fallbackList?.name || 'General'}</strong> or delete everything?
              </p>
            ) : (
              <p style={{ fontSize: 14, color: 'var(--md-on-surface-variant)', lineHeight: 1.45 }}>
                This list has no tasks. Deleting it cannot be undone.
              </p>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              {listTasks.length > 0 && fallbackList && (
                <button
                  type="button"
                  className="btn btn-filled"
                  style={{ justifyContent: 'center' }}
                  onClick={() => {
                    setConfirmDeleteOpen(false);
                    deleteList(list.id, { taskAction: 'move', targetListId: fallbackList.id });
                    onDeletedList();
                  }}
                >
                  <Icon name="drive_file_move" size={18} />
                  Move Tasks to {fallbackList.name} &amp; Delete List
                </button>
              )}

              <button
                type="button"
                className="btn btn-outlined"
                style={{
                  justifyContent: 'center',
                  color: 'var(--md-error)',
                  borderColor: 'var(--md-error)',
                }}
                onClick={() => {
                  setConfirmDeleteOpen(false);
                  if (listTasks.length > 0) {
                    deleteList(list.id, { taskAction: 'delete', targetListId: fallbackList?.id });
                  } else {
                    deleteList(list.id, { taskAction: 'move', targetListId: fallbackList?.id });
                  }
                  onDeletedList();
                }}
              >
                <Icon name="delete_forever" size={18} />
                {listTasks.length > 0 ? 'Delete List & All Tasks' : 'Delete List'}
              </button>

              <button
                type="button"
                className="btn btn-text"
                style={{ justifyContent: 'center' }}
                onClick={() => setConfirmDeleteOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
