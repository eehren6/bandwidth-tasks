import React, { useEffect, useRef, useState } from 'react';
import { ComplexityLevel, ListSortMode, Task, TaskPriority } from '../types/models';
import { useAppStore } from '../data/store';
import {
  COMPLEXITY_META,
  getCalendarEventBandwidth,
  isActionableTask,
} from '../lib/bandwidth';
import {
  applyManualTaskOrder,
  reorderTaskIds,
  sortTasks,
  SORT_MODE_OPTIONS,
} from '../lib/taskSorting';
import { formatTime12h } from '../lib/dateUtils';
import { useTodayDate } from '../lib/useTodayDate';
import { openExternalUrl } from '../lib/androidBridge';
import { getCalendarEventOpenUrl } from '../lib/googleCalendar';
import { BandwidthHero } from './BandwidthHero';
import { CollapsibleListTaskGroups } from './CollapsibleListTaskGroups';
import { PendingAssignmentsBanner } from './PendingAssignmentsBanner';
import { QuickAddBar } from './QuickAddBar';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface TodayViewProps {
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

export const TodayView: React.FC<TodayViewProps> = ({ onEditTask, onOpenNewTask }) => {
  const {
    mode,
    currentUser,
    visibleOtherMembers,
    visibleTasks,
    visibleLists,
    calendarEvents,
    calendarConnected,
    calendarSyncing,
    connectGoogleCalendar,
    syncGoogleCalendarNow,
    syncIcsFeedsNow,
    moveTaskToDate,
    clearCompletedToday,
    toggleCalendarEventIncluded,
    updateCalendarEventComplexity,
    updateDashboardSettings,
  } = useAppStore();

  // 'mine' | 'all' | specific opted-in member UID
  const [scopeFilter, setScopeFilter] = useState<string>('mine');
  const [completedExpanded, setCompletedExpanded] = useState<boolean>(false);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState<number>(0);
  const draggedTaskIdRef = useRef<string | null>(null);
  const dragOverTaskIdRef = useRef<string | null>(null);
  const todayListContainerRef = useRef<HTMLDivElement | null>(null);
  const today = useTodayDate();
  const sortMode: ListSortMode = currentUser.dashboard.defaultTaskSort ?? 'time_asc';
  const groupByList = Boolean(currentUser.dashboard.groupTasksByList);
  const manualTodaySort = Boolean(currentUser.dashboard.manualTodaySortEnabled);

  useEffect(() => {
    setScopeFilter('mine');
  }, [currentUser.uid]);

  const filterByScope = (task: Task) => {
    if (scopeFilter === 'mine') return task.assigneeId === currentUser.uid;
    if (scopeFilter === 'all') return true;
    return task.assigneeId === scopeFilter;
  };

  const overdueTasks = visibleTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        isActionableTask(t) &&
        t.scheduledDate !== null &&
        t.scheduledDate < today &&
        filterByScope(t)
    )
    .sort((a, b) => (a.scheduledDate || '').localeCompare(b.scheduledDate || ''));

  const baseTodayTodoTasks = sortTasks(
    visibleTasks.filter(
      (t) =>
        t.status === 'todo' &&
        isActionableTask(t) &&
        t.scheduledDate === today &&
        filterByScope(t)
    ),
    sortMode,
    currentUser.bandwidth
  );

  const todayTodoTasks = manualTodaySort
    ? applyManualTaskOrder(baseTodayTodoTasks, currentUser.dashboard.todayTaskOrder)
    : baseTodayTodoTasks;

  const commitManualReorder = (fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    const currentIds = todayTodoTasks.map((t) => t.id);
    const reorderedVisible = reorderTaskIds(currentIds, fromId, toId);
    const visibleSet = new Set(reorderedVisible);
    const preservedOther = (currentUser.dashboard.todayTaskOrder || []).filter(
      (id) => !visibleSet.has(id)
    );
    updateDashboardSettings({
      todayTaskOrder: [...reorderedVisible, ...preservedOther].slice(0, 200),
    });
  };

  const moveManualTaskByOffset = (taskId: string, offset: -1 | 1) => {
    const ids = todayTodoTasks.map((t) => t.id);
    const idx = ids.indexOf(taskId);
    const nextIdx = idx + offset;
    if (idx === -1 || nextIdx < 0 || nextIdx >= ids.length) return;
    commitManualReorder(taskId, ids[nextIdx]);
  };

  const startPointerDrag = (taskId: string, e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (!isTouch) {
      e.preventDefault();
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const moveThresholdPx = isTouch ? 12 : 8;
    const holdDelayMs = isTouch ? 150 : 0;

    let dragActivated = false;
    let holdReady = holdDelayMs === 0;
    let holdTimer: number | null = null;
    let rowSlots: Array<{ id: string; midY: number }> = [];

    const captureRowSlots = () => {
      const container = todayListContainerRef.current;
      rowSlots = container
        ? Array.from(container.querySelectorAll<HTMLElement>('[data-today-task-id]')).map((row) => {
            const rect = row.getBoundingClientRect();
            return {
              id: row.getAttribute('data-today-task-id') || '',
              midY: rect.top + rect.height / 2,
            };
          })
        : [];
    };

    const activateDrag = (currentY: number) => {
      if (dragActivated) return;
      dragActivated = true;
      captureRowSlots();
      draggedTaskIdRef.current = taskId;
      dragOverTaskIdRef.current = taskId;
      setDraggedTaskId(taskId);
      setDragOverTaskId(taskId);
      setDragOffsetY(currentY - startY);
    };

    if (holdDelayMs > 0) {
      holdTimer = window.setTimeout(() => {
        holdReady = true;
        holdTimer = null;
      }, holdDelayMs);
    }

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      if (!dragActivated) {
        // On touch, if the user moves significantly before the short hold completes,
        // or swipes mostly horizontally, cancel so normal scrolling/swiping is never hijacked.
        if (isTouch && !holdReady && Math.hypot(dx, dy) > 10) {
          cancelDrag();
          return;
        }
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > moveThresholdPx) {
          cancelDrag();
          return;
        }
        if (holdReady && Math.abs(dy) >= moveThresholdPx) {
          activateDrag(ev.clientY);
        } else {
          return;
        }
      }

      if (draggedTaskIdRef.current !== taskId) return;
      ev.preventDefault();
      setDragOffsetY(ev.clientY - startY);
      let closestId: string | null = null;
      let closestDist = Infinity;
      for (const slot of rowSlots) {
        const dist = Math.abs(ev.clientY - slot.midY);
        if (dist < closestDist) {
          closestDist = dist;
          closestId = slot.id;
        }
      }
      if (closestId && closestId !== dragOverTaskIdRef.current) {
        dragOverTaskIdRef.current = closestId;
        setDragOverTaskId(closestId);
      }
    };

    const cleanup = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', cancelDrag);
      draggedTaskIdRef.current = null;
      dragOverTaskIdRef.current = null;
      setDraggedTaskId(null);
      setDragOverTaskId(null);
      setDragOffsetY(0);
    };

    const finishDrag = () => {
      const wasActivated = dragActivated;
      const fromId = draggedTaskIdRef.current;
      const toId = dragOverTaskIdRef.current;
      cleanup();
      if (wasActivated && fromId && toId && fromId !== toId) {
        commitManualReorder(fromId, toId);
      }
    };

    const cancelDrag = () => {
      cleanup();
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', cancelDrag);
  };

  const draggedIdx = draggedTaskId ? todayTodoTasks.findIndex((t) => t.id === draggedTaskId) : -1;
  const dragOverIdx = dragOverTaskId ? todayTodoTasks.findIndex((t) => t.id === dragOverTaskId) : -1;

  const renderTodayTaskRow = (task: Task, showListBadge = true) => {
    if (!manualTodaySort) {
      return (
        <TaskCard
          key={task.id}
          task={task}
          onEdit={onEditTask}
          showListBadge={showListBadge}
        />
      );
    }

    const isDragging = draggedTaskId === task.id;
    const isDragOver = dragOverTaskId === task.id && draggedTaskId !== task.id;
    const dropEdgeClass = isDragOver
      ? draggedIdx !== -1 && dragOverIdx !== -1 && draggedIdx < dragOverIdx
        ? 'drag-over-bottom'
        : 'drag-over-top'
      : '';
    const dragHandleNode = (
      <button
        type="button"
        className="task-drag-handle"
        aria-label={`Drag to reorder "${task.title}" (or use Up/Down arrows)`}
        title="Drag to reorder (or press Up/Down arrows)"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => startPointerDrag(task.id, e)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveManualTaskByOffset(task.id, -1);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveManualTaskByOffset(task.id, 1);
          }
        }}
      >
        <Icon name="drag_indicator" size={20} />
      </button>
    );

    return (
      <div
        key={task.id}
        data-today-task-id={task.id}
        className={`draggable-task-row ${isDragging ? 'dragging' : ''} ${dropEdgeClass}`}
        style={
          isDragging
            ? {
                transform: `translate3d(0, ${dragOffsetY}px, 0) scale(1.015)`,
              }
            : undefined
        }
      >
        <TaskCard
          task={task}
          onEdit={onEditTask}
          showListBadge={showListBadge}
          dragHandle={dragHandleNode}
        />
      </div>
    );
  };

  const todayDoneTasks = visibleTasks.filter(
    (t) =>
      t.status === 'done' &&
      !t.clearedFromTodayAt &&
      t.scheduledDate === today &&
      filterByScope(t)
  );

  const myTodayEvents = calendarEvents.filter(
    (ev) => ev.uid === currentUser.uid && ev.date === today && !ev.isAppManagedTask
  );

  return (
    <div className="content-container">
      <BandwidthHero dateStr={today} />

      <PendingAssignmentsBanner onEditTask={onEditTask} />

      {currentUser.dashboard.showQuickAdd && (
        <QuickAddBar defaultDate={today} onOpenFullEditor={(prefill) => onOpenNewTask(prefill)} />
      )}

      {/* Overdue Tray */}
      {currentUser.dashboard.showOverdueTray && overdueTasks.length > 0 && (
        <section className="m3-card" style={{ borderColor: 'var(--md-error-container)' }}>
          <div className="section-header">
            <h3 className="section-title" style={{ color: 'var(--md-error)' }}>
              <Icon name="schedule_send" size={20} />
              Overdue ({overdueTasks.length})
            </h3>
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              onClick={() => overdueTasks.forEach((t) => moveTaskToDate(t.id, today))}
            >
              Move all to Today
            </button>
          </div>
          {groupByList ? (
            <CollapsibleListTaskGroups
              viewKey="today_overdue"
              tasks={overdueTasks}
              lists={visibleLists}
              onEditTask={onEditTask}
              showDateBadge
              todayStr={today}
            />
          ) : (
            <div className="task-list-stack">
              {overdueTasks.map((task) => (
                <TaskCard key={task.id} task={task} onEdit={onEditTask} highlightOverdue />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Calendar Events affecting Bandwidth (Google Calendar + Apple / .ics feeds) */}
      {currentUser.dashboard.showCalendarEvents && myTodayEvents.length > 0 && (
        <section className="m3-card">
          <div className="section-header">
            <h3 className="section-title">
              <Icon name="calendar_month" size={20} style={{ color: 'var(--md-tertiary)' }} />
              Calendar Events Today
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                {currentUser.bandwidth.includeCalendarEvents
                  ? 'Counted toward daily capacity'
                  : 'Excluded in settings'}
              </span>
              {mode === 'firebase' &&
                (calendarConnected ||
                  currentUser.calendarSyncEnabled ||
                  (currentUser.icsCalendarFeeds || []).some((f) => f.enabled)) && (
                  <button
                    type="button"
                    className="btn btn-outlined btn-sm"
                    disabled={calendarSyncing}
                    onClick={() => {
                      const hasGoogle = calendarConnected || currentUser.calendarSyncEnabled;
                      const hasIcs = (currentUser.icsCalendarFeeds || []).some((f) => f.enabled);
                      if (hasGoogle) {
                        void (
                          currentUser.calendarBackendConnected
                            ? syncGoogleCalendarNow(true)
                            : connectGoogleCalendar()
                        );
                      }
                      if (hasIcs) {
                        void syncIcsFeedsNow(!hasGoogle);
                      }
                    }}
                    title="Sync connected calendars"
                  >
                    <Icon name="sync" size={15} />
                    {calendarSyncing ? 'Syncing…' : 'Sync'}
                  </button>
                )}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {myTodayEvents.map((ev) => {
              const evPct = getCalendarEventBandwidth(ev, currentUser.bandwidth);
              const canOpenExternal = ev.source !== 'ics' || Boolean(ev.htmlLink);
              return (
                <div
                  key={ev.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    borderRadius: 12,
                    background: 'var(--md-surface-container-lowest)',
                    border: '1px solid var(--md-outline-variant)',
                    opacity: ev.excludeFromBandwidth ? 0.58 : 1,
                    flexWrap: 'wrap',
                  }}
                >
                  <div
                    role={canOpenExternal ? 'button' : undefined}
                    tabIndex={canOpenExternal ? 0 : undefined}
                    onClick={
                      canOpenExternal
                        ? () => void openExternalUrl(getCalendarEventOpenUrl(ev))
                        : undefined
                    }
                    onKeyDown={
                      canOpenExternal
                        ? (e) => {
                            if (e.target !== e.currentTarget) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void openExternalUrl(getCalendarEventOpenUrl(ev));
                            }
                          }
                        : undefined
                    }
                    title={
                      canOpenExternal
                        ? `Open "${ev.title}" in ${ev.calendarName || 'Calendar'}`
                        : `${ev.title} (${ev.calendarName || 'Calendar Feed'})`
                    }
                    aria-label={
                      canOpenExternal
                        ? `Open "${ev.title}" in ${ev.calendarName || 'Calendar'}`
                        : undefined
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      minWidth: 0,
                      flex: '1 1 180px',
                      cursor: canOpenExternal ? 'pointer' : 'default',
                      borderRadius: 8,
                    }}
                  >
                    <Icon name="event" size={18} style={{ color: 'var(--md-tertiary)', flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 13.5,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={{ overflowWrap: 'anywhere' }}>{ev.title}</span>
                        {canOpenExternal && (
                          <Icon
                            name="open_in_new"
                            size={13}
                            style={{ color: 'var(--md-on-surface-variant)', flexShrink: 0 }}
                          />
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                        {formatTime12h(ev.startTime)} – {formatTime12h(ev.endTime)} ({ev.durationMinutes}m)
                        {ev.calendarName ? ` · ${ev.calendarName}` : ''}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <select
                      className="m3-select"
                      value={ev.complexity}
                      onChange={(e) =>
                        updateCalendarEventComplexity(ev.id, e.target.value as ComplexityLevel)
                      }
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      disabled={ev.excludeFromBandwidth}
                    >
                      {(['low', 'medium', 'high', 'draining'] as ComplexityLevel[]).map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {COMPLEXITY_META[lvl].label}
                        </option>
                      ))}
                    </select>
                    <span
                      className="bw-pill"
                      style={{
                        background: 'var(--md-tertiary-container)',
                        color: 'var(--md-on-tertiary-container)',
                      }}
                    >
                      {ev.excludeFromBandwidth ? '0%' : `${evPct}%`}
                    </span>
                    <button
                      type="button"
                      className="chip"
                      onClick={() => toggleCalendarEventIncluded(ev.id)}
                    >
                      {ev.excludeFromBandwidth ? 'Include' : 'Ignore'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Today Task List */}
      <section>
        <div className="section-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h3 className="section-title">
            <Icon name="today" size={20} style={{ color: 'var(--md-primary)' }} />
            Today&apos;s Tasks ({todayTodoTasks.length})
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`chip ${groupByList ? 'selected' : ''}`}
              onClick={() => updateDashboardSettings({ groupTasksByList: !groupByList })}
              title="Toggle grouping tasks by List"
            >
              <Icon name="view_agenda" size={14} />
              By List
            </button>
            <button
              type="button"
              className={`chip ${manualTodaySort ? 'selected' : ''}`}
              aria-pressed={manualTodaySort}
              onClick={() =>
                updateDashboardSettings({ manualTodaySortEnabled: !manualTodaySort })
              }
              title={
                manualTodaySort
                  ? 'Manual Sort is on — press and drag the handle on any task to reorder (tap to switch back to auto-sort)'
                  : 'Switch to Manual Sort to drag tasks into your own order'
              }
            >
              <Icon name="drag_indicator" size={14} />
              Manual Sort
            </button>
            {!manualTodaySort && (
              <select
                className="m3-select"
                aria-label="Sort Today's tasks"
                value={sortMode}
                onChange={(e) =>
                  updateDashboardSettings({ defaultTaskSort: e.target.value as ListSortMode })
                }
                style={{ width: 'auto', padding: '5px 10px', fontSize: 12 }}
              >
                {SORT_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Sort: {opt.label}
                  </option>
                ))}
              </select>
            )}
            {visibleOtherMembers.length > 0 && (
              <>
                <button
                  type="button"
                  className={`chip ${scopeFilter === 'mine' ? 'selected' : ''}`}
                  onClick={() => setScopeFilter('mine')}
                >
                  My Tasks
                </button>
                <button
                  type="button"
                  className={`chip ${scopeFilter === 'all' ? 'selected' : ''}`}
                  onClick={() => setScopeFilter('all')}
                >
                  All Shared
                </button>
                {visibleOtherMembers.map((member) => (
                  <button
                    key={member.uid}
                    type="button"
                    className={`chip ${scopeFilter === member.uid ? 'selected' : ''}`}
                    onClick={() => setScopeFilter(member.uid)}
                  >
                    {member.displayName}
                  </button>
                ))}
              </>
            )}
          </div>
        </div>

        {todayTodoTasks.length === 0 ? (
          <div className="m3-card" style={{ textAlign: 'center', padding: 32 }}>
            <Icon name="task_alt" size={38} style={{ color: 'var(--md-primary)', marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: 16 }}>All clear for today!</div>
            <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
              Add a task above or pull something forward from Upcoming if you have spare capacity.
            </div>
          </div>
        ) : groupByList ? (
          <div ref={todayListContainerRef}>
            <CollapsibleListTaskGroups
              viewKey="today"
              tasks={todayTodoTasks}
              lists={visibleLists}
              onEditTask={onEditTask}
              renderTask={manualTodaySort ? (task) => renderTodayTaskRow(task, false) : undefined}
            />
          </div>
        ) : (
          <div ref={todayListContainerRef} className="task-list-stack">
            {todayTodoTasks.map((task) => renderTodayTaskRow(task, true))}
          </div>
        )}
      </section>

      {/* Completed Today (collapsed by default) */}
      {currentUser.dashboard.showCompletedToday && todayDoneTasks.length > 0 && (
        <section>
          <div className="section-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3 className="section-title" style={{ color: 'var(--md-on-surface-variant)' }}>
              <Icon name="check_circle" size={19} style={{ color: 'var(--md-success)' }} />
              Completed Today ({todayDoneTasks.length})
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-tonal btn-sm"
                onClick={() => setCompletedExpanded((v) => !v)}
                aria-expanded={completedExpanded}
              >
                <Icon name={completedExpanded ? 'expand_less' : 'expand_more'} size={16} />
                {completedExpanded ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                className="btn btn-outlined btn-sm"
                onClick={() => clearCompletedToday(todayDoneTasks.map((t) => t.id))}
                title="Clear completed tasks from Today (keeps your daily Bandwidth & History)"
              >
                <Icon name="clear_all" size={16} />
                Clear Completed
              </button>
            </div>
          </div>
          {completedExpanded && (
            <div className="task-list-stack">
              {todayDoneTasks.map((task) => (
                <TaskCard key={task.id} task={task} onEdit={onEditTask} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
