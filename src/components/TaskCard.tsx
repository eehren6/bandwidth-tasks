import React, { useRef, useState } from 'react';
import { RecurrenceEditScope, Task } from '../types/models';
import { useAppStore } from '../data/store';
import {
  COMPLEXITY_META,
  getCompletedTaskBandwidth,
  getEffectiveTaskBandwidth,
  isActionableTask,
} from '../lib/bandwidth';
import { getTaskPriority, PRIORITY_META } from '../lib/taskSorting';
import { formatDateTimeShort, formatDuration, formatFriendlyDate, formatTime12h, getTodayString } from '../lib/dateUtils';
import { formatRecurrenceSummary } from '../lib/recurrence';
import { openExternalUrl } from '../lib/androidBridge';
import { getCalendarDayUrl } from '../lib/googleCalendar';
import { fireMiniConfetti } from '../lib/confetti';
import { Icon } from './Icon';
import { ImageLightbox, ModalDialog } from './ModalDialog';
import { RecurringScopeDialog } from './RecurringScopeDialog';

const SWIPE_MAX_OFFSET = 144;
const SWIPE_SNAP_THRESHOLD = 54;

interface TaskCardProps {
  task: Task;
  onEdit: (task: Task) => void;
  showListBadge?: boolean;
  showDateBadge?: boolean;
  highlightOverdue?: boolean;
  dragHandle?: React.ReactNode;
}

export const TaskCard: React.FC<TaskCardProps> = ({
  task,
  onEdit,
  showListBadge = true,
  showDateBadge = false,
  highlightOverdue = false,
  dragHandle,
}) => {
  const {
    currentUser,
    allMembers,
    visibleLists,
    tags,
    toggleTaskComplete,
    pushTaskToTomorrow,
    moveTaskToDate,
    toggleSubtask,
    setTaskActualBandwidth,
    pushTaskToCalendar,
    archiveTask,
    deleteTask,
  } = useAppStore();

  const [editingActual, setEditingActual] = useState(false);
  const [actualDraft, setActualDraft] = useState('');
  const [showSubtasks, setShowSubtasks] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [pushingToCal, setPushingToCal] = useState(false);

  // Swipe-to-archive / delete gesture state
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'archive' | 'delete' | null>(null);
  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseOffset: number;
    locked: 'none' | 'horizontal' | 'vertical';
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const handleCardClick = () => {
    if (Date.now() < suppressClickUntilRef.current) return;
    if (swipeOffset !== 0) {
      setSwipeOffset(0);
      return;
    }
    onEdit(task);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '.task-drag-handle, input, textarea, select, a, .task-swipe-action-btn'
      )
    ) {
      return;
    }
    swipeStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseOffset: swipeOffset,
      locked: 'none',
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (st.locked === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        st.locked = 'vertical';
        return;
      }
      // Only start horizontal swipe when swiping left, or swiping right while tray is open
      if (dx > 0 && st.baseOffset === 0) {
        st.locked = 'vertical';
        return;
      }
      st.locked = 'horizontal';
      setIsSwiping(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
    }
    if (st.locked === 'horizontal') {
      const nextOffset = Math.max(-SWIPE_MAX_OFFSET, Math.min(0, st.baseOffset + dx));
      setSwipeOffset(nextOffset);
    }
  };

  const finishSwipe = (e: React.PointerEvent<HTMLElement>) => {
    const st = swipeStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const wasHorizontal = st.locked === 'horizontal';
    swipeStateRef.current = null;
    if (wasHorizontal) {
      suppressClickUntilRef.current = Date.now() + 250;
      setIsSwiping(false);
      setSwipeOffset((cur) => (cur <= -SWIPE_SNAP_THRESHOLD ? -SWIPE_MAX_OFFSET : 0));
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
  };

  const handleConfirmArchive = () => {
    setConfirmAction(null);
    setSwipeOffset(0);
    archiveTask(task.id);
  };

  const handleConfirmDelete = (scope?: RecurrenceEditScope) => {
    setConfirmAction(null);
    setSwipeOffset(0);
    deleteTask(task.id, scope);
  };

  const isDone = task.status === 'done';
  const plannedPct = getEffectiveTaskBandwidth(task, currentUser.bandwidth);
  const usedPct = getCompletedTaskBandwidth(task, currentUser.bandwidth);
  const displayPct = isDone ? usedPct : plannedPct;

  const list = visibleLists.find((l) => l.id === task.listId);
  const assignee = allMembers.find((m) => m.uid === task.assigneeId);
  const taskTags = tags.filter((t) => task.tagIds.includes(t.id));
  const taskPriority = getTaskPriority(task);

  const doneSubtasks = task.subtasks.filter((s) => s.done).length;
  const totalSubtasks = task.subtasks.length;
  const subtaskPct = totalSubtasks > 0 ? Math.round((doneSubtasks / totalSubtasks) * 100) : 0;

  const openActualEditor = (e: React.MouseEvent) => {
    e.stopPropagation();
    setActualDraft(String(usedPct));
    setEditingActual(true);
  };

  const saveActual = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(actualDraft);
    if (!Number.isNaN(val) && val >= 0 && val <= 200) {
      setTaskActualBandwidth(task.id, Math.round(val));
    }
    setEditingActual(false);
  };

  return (
    <div className="task-swipe-container">
      {/* Revealed swipe actions behind the card */}
      <div className="task-swipe-actions" aria-hidden={swipeOffset === 0}>
        <button
          type="button"
          className="task-swipe-action-btn archive"
          tabIndex={swipeOffset < 0 ? 0 : -1}
          aria-label={`Archive "${task.title}"`}
          onClick={(e) => {
            e.stopPropagation();
            setConfirmAction('archive');
          }}
        >
          <Icon name="archive" size={20} />
          <span>Archive</span>
        </button>
        <button
          type="button"
          className="task-swipe-action-btn delete"
          tabIndex={swipeOffset < 0 ? 0 : -1}
          aria-label={`Delete "${task.title}"`}
          onClick={(e) => {
            e.stopPropagation();
            setConfirmAction('delete');
          }}
        >
          <Icon name="delete" size={20} />
          <span>Delete</span>
        </button>
      </div>

      <article
        className={`task-card ${isDone ? 'done' : ''} ${dragHandle ? 'has-drag-handle' : ''} ${isSwiping ? 'swiping' : ''}`}
        style={swipeOffset !== 0 ? { transform: `translateX(${swipeOffset}px)` } : undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishSwipe}
        onPointerCancel={finishSwipe}
      >
        <div className="task-card-top">
          {dragHandle}
          <button
            type="button"
            role="checkbox"
            aria-checked={isDone}
            className={`task-check-btn ${isDone ? 'checked' : ''}`}
            onClick={(e) => {
              if (!isDone) {
                const rect = e.currentTarget.getBoundingClientRect();
                const cx = rect.width > 0 ? rect.left + rect.width / 2 : e.clientX;
                const cy = rect.height > 0 ? rect.top + rect.height / 2 : e.clientY;
                fireMiniConfetti(cx, cy);
              }
              toggleTaskComplete(task.id);
            }}
            aria-label={isDone ? `Mark "${task.title}" as incomplete` : `Mark "${task.title}" as complete`}
          >
            {isDone && <Icon name="check" size={15} />}
          </button>

          <div
            className="task-body"
            role="button"
            tabIndex={0}
            aria-label={`Edit task: ${task.title}`}
            onClick={handleCardClick}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleCardClick();
              }
            }}
          >
          <div className="task-title-row">
            <span className="task-title">{task.title}</span>
            {taskPriority !== 'none' && (
              <span
                className="meta-badge"
                style={{
                  background: PRIORITY_META[taskPriority].bg,
                  color: PRIORITY_META[taskPriority].color,
                  fontWeight: 700,
                }}
                title={`${PRIORITY_META[taskPriority].label} priority`}
              >
                <Icon name="flag" size={12} filled />
                {PRIORITY_META[taskPriority].shortLabel}
              </span>
            )}
            {task.isPrivate && (
              <span className="meta-badge private" title="Private to your account">
                <Icon name="lock" size={12} />
                Private
              </span>
            )}
            {task.assignmentStatus === 'pending' && task.assigneeId !== currentUser.uid && (
              <span className="meta-badge" title="Waiting for assignee to accept">
                <Icon name="hourglass_empty" size={12} />
                Awaiting {assignee?.displayName || 'assignee'}
              </span>
            )}
            {task.assignmentStatus === 'declined' && (
              <span
                className="meta-badge"
                style={{
                  background: 'var(--md-error-container)',
                  color: 'var(--md-on-error-container)',
                }}
                title={task.declineReason || 'Declined by assignee'}
              >
                <Icon name="person_off" size={12} />
                {task.declineReason || 'Declined'}
              </span>
            )}
            {task.watcherUids && task.watcherUids.length > 0 && (
              <span
                className="meta-badge"
                title={`Notifies ${task.watcherUids
                  .map((uid) => allMembers.find((m) => m.uid === uid)?.displayName || 'watcher')
                  .join(', ')} when completed`}
              >
                <Icon name="visibility" size={12} />
                {task.watcherUids
                  .map((uid) => allMembers.find((m) => m.uid === uid)?.displayName?.split(' ')[0] || 'Watcher')
                  .join(', ')}
              </span>
            )}
          </div>
        </div>

        {/* Right side: Assignee + Bandwidth Pill + Quick Reschedule */}
        <div className="task-actions">
          {assignee && (
            <span
              className="avatar-circle sm"
              style={{ background: assignee.avatarColor }}
              title={`Assigned to ${assignee.displayName}`}
            >
              {assignee.initials}
            </span>
          )}

          {isDone ? (
            <button
              type="button"
              className="bw-pill used"
              onClick={openActualEditor}
              title="Click to adjust actual Bandwidth used"
            >
              <Icon name="check_circle" size={14} filled />
              {displayPct}%
            </button>
          ) : (
            <button
              type="button"
              className={`bw-pill ${displayPct >= 30 ? 'heavy' : ''}`}
              onClick={() => onEdit(task)}
              title={
                task.bandwidthOverridePct !== null
                  ? 'Custom Bandwidth override (click to edit)'
                  : 'Auto-calculated from Time & Complexity (click to adjust)'
              }
            >
              {displayPct}%
            </button>
          )}

          {!isDone && (highlightOverdue || task.isSomeday) && (
            <button
              type="button"
              className="btn btn-tonal btn-sm"
              onClick={() => moveTaskToDate(task.id, getTodayString())}
              title={task.isSomeday ? 'Move Someday task to Today' : 'Move overdue task to Today'}
            >
              Today
            </button>
          )}

          {!isDone && !highlightOverdue && !task.isSomeday && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => pushTaskToTomorrow(task.id)}
              aria-label="Push to tomorrow"
              title="Push to tomorrow"
            >
              <Icon name="event_upcoming" size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="task-card-details" onClick={handleCardClick}>
        <div className="task-meta-row">
          {showListBadge && list && (
            <span className="meta-badge">
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: list.color,
                  display: 'inline-block',
                }}
              />
              {list.name}
            </span>
          )}

          {task.isSomeday && (
            <span
              className="meta-badge"
              style={{
                background: 'var(--md-secondary-container)',
                color: 'var(--md-on-secondary-container)',
              }}
              title="Parked in Someday"
            >
              <Icon name="cloud_queue" size={12} />
              Someday
            </span>
          )}

          {(showDateBadge || highlightOverdue) && task.scheduledDate && (
            <span
              className="meta-badge"
              style={
                highlightOverdue
                  ? { background: 'var(--md-error-container)', color: 'var(--md-on-error-container)' }
                  : undefined
              }
            >
              <Icon name="calendar_today" size={12} />
              {formatFriendlyDate(task.scheduledDate)}
            </span>
          )}

          {task.scheduledTime && (
            <span className="meta-badge">
              <Icon name="schedule" size={12} />
              {formatTime12h(task.scheduledTime)}
              {task.durationMinutes ? ` (${formatDuration(task.durationMinutes)})` : ''}
            </span>
          )}

          {!task.scheduledTime && task.durationMinutes && (
            <span className="meta-badge">
              <Icon name="hourglass_top" size={12} />
              {formatDuration(task.durationMinutes)}
            </span>
          )}

          {task.complexity && (
            <span className="meta-badge">
              <Icon name={COMPLEXITY_META[task.complexity].icon} size={12} />
              {COMPLEXITY_META[task.complexity].shortLabel}
            </span>
          )}

          {task.recurrence && (
            <span className="meta-badge" title={formatRecurrenceSummary(task.recurrence)}>
              <Icon name="repeat" size={12} />
              {formatRecurrenceSummary(task.recurrence)}
            </span>
          )}

          {task.googleCalendarEventId ? (
            <button
              type="button"
              className="meta-badge"
              style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
              onClick={(e) => {
                e.stopPropagation();
                void openExternalUrl(getCalendarDayUrl(task.scheduledDate));
              }}
              title="Open synced event in Google Calendar"
              aria-label={`Open "${task.title}" in Google Calendar`}
            >
              <Icon name="event_available" size={12} />
              Synced
              <Icon name="open_in_new" size={11} />
            </button>
          ) : (
            currentUser.calendarBackendConnected &&
            currentUser.calendarTaskPushMode === 'manual' &&
            Boolean(task.scheduledDate) &&
            !isDone &&
            task.assigneeId === currentUser.uid &&
            isActionableTask(task) && (
              <button
                type="button"
                className="meta-badge"
                disabled={pushingToCal}
                style={{
                  border: '1px solid var(--md-outline-variant)',
                  cursor: pushingToCal ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  background: 'var(--md-surface-container-low)',
                  color: 'var(--md-primary)',
                }}
                onClick={async (e) => {
                  e.stopPropagation();
                  setPushingToCal(true);
                  try {
                    await pushTaskToCalendar(task.id);
                  } finally {
                    setPushingToCal(false);
                  }
                }}
                title="Add this task to Google Calendar"
                aria-label={`Add "${task.title}" to Google Calendar`}
              >
                <Icon name="calendar_add_on" size={12} />
                {pushingToCal ? 'Adding…' : 'Add to Cal'}
              </button>
            )
          )}

          {task.reminders.length > 0 && (
            <span
              className="meta-badge reminder"
              title={`Reminder at ${formatDateTimeShort(task.reminders[0].triggerAt)}`}
            >
              <Icon name="notifications_active" size={12} />
              {formatDateTimeShort(task.reminders[0].triggerAt)}
            </span>
          )}

          {task.gmailSource && (
            <a
              href={task.gmailSource.permalink}
              target="_blank"
              rel="noreferrer"
              className="meta-badge gmail"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openExternalUrl(task.gmailSource!.permalink);
              }}
              title={`Open Gmail thread: ${task.gmailSource.subject}`}
            >
              <Icon name="mail" size={12} />
              Gmail
            </a>
          )}

          {taskTags.map((tag) => (
            <span
              key={tag.id}
              className="meta-badge"
              style={{
                border: `1px solid ${tag.color}55`,
                color: tag.color,
                background: `${tag.color}14`,
              }}
            >
              #{tag.name}
            </span>
          ))}
        </div>

        {task.attachments && task.attachments.length > 0 && (
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            {task.attachments.map((att) => (
              <img
                key={att.id}
                src={att.dataUrl}
                alt={att.name}
                onClick={() => setLightboxSrc(att.dataUrl)}
                style={{
                  width: 64,
                  height: 64,
                  objectFit: 'cover',
                  borderRadius: 10,
                  border: '1px solid var(--md-outline-variant)',
                  cursor: 'pointer',
                }}
                title="Tap to view image"
              />
            ))}
          </div>
        )}

        {lightboxSrc && (
          <ImageLightbox
            src={lightboxSrc}
            alt="Task attachment"
            onClose={() => setLightboxSrc(null)}
          />
        )}

        {/* Subtasks progress & expandable inline checklist */}
        {totalSubtasks > 0 && (
          <div className="subtask-bar" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setShowSubtasks((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                border: 'none',
                background: 'transparent',
                padding: 0,
                fontSize: 12,
                color: 'var(--md-on-surface-variant)',
                width: 'fit-content',
              }}
            >
              <Icon name={showSubtasks ? 'expand_less' : 'checklist'} size={15} />
              <span>
                {doneSubtasks}/{totalSubtasks} subtasks
              </span>
              <div className="subtask-progress-track">
                <div className="subtask-progress-fill" style={{ width: `${subtaskPct}%` }} />
              </div>
            </button>

            {showSubtasks && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingLeft: 4, marginTop: 2 }}>
                {task.subtasks.map((st) => (
                  <label
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12.5,
                      cursor: 'pointer',
                      textDecoration: st.done ? 'line-through' : 'none',
                      color: st.done ? 'var(--md-on-surface-variant)' : 'var(--md-on-surface)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={st.done}
                      onChange={() => toggleSubtask(task.id, st.id)}
                    />
                    {st.title}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inline actual bandwidth adjustment after completion */}
        {isDone && editingActual && (
          <form
            onSubmit={saveActual}
            onClick={(e) => e.stopPropagation()}
            style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}
          >
            <span style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>Actual used %:</span>
            <input
              type="number"
              min={0}
              max={200}
              value={actualDraft}
              onChange={(e) => setActualDraft(e.target.value)}
              className="m3-input"
              style={{ width: 72, padding: '4px 8px', fontSize: 12.5 }}
              autoFocus
            />
            <button type="submit" className="btn btn-filled btn-sm">
              Save
            </button>
            <button
              type="button"
              className="btn btn-text btn-sm"
              onClick={() => setEditingActual(false)}
            >
              Cancel
            </button>
          </form>
        )}
      </div>
      </article>

      {confirmAction === 'archive' && (
        <ModalDialog
          onClose={() => {
            setConfirmAction(null);
            setSwipeOffset(0);
          }}
          ariaLabel="Confirm archive task"
        >
          <div className="dialog-header">
            <h2 style={{ fontSize: 17 }}>Archive task?</h2>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setConfirmAction(null);
                setSwipeOffset(0);
              }}
              aria-label="Close"
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog-body">
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
              Archive <strong>{task.title}</strong>? It will be cleared from your active lists while keeping past Bandwidth history intact.
            </p>
          </div>
          <div className="dialog-footer">
            <button
              type="button"
              className="btn btn-text btn-sm"
              onClick={() => {
                setConfirmAction(null);
                setSwipeOffset(0);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-filled btn-sm"
              onClick={handleConfirmArchive}
            >
              <Icon name="archive" size={16} />
              Archive
            </button>
          </div>
        </ModalDialog>
      )}

      {confirmAction === 'delete' && Boolean(task.recurrence) && (
        <RecurringScopeDialog
          mode="delete"
          taskTitle={task.title}
          onSelect={(scope) => handleConfirmDelete(scope)}
          onCancel={() => {
            setConfirmAction(null);
            setSwipeOffset(0);
          }}
        />
      )}

      {confirmAction === 'delete' && !task.recurrence && (
        <ModalDialog
          onClose={() => {
            setConfirmAction(null);
            setSwipeOffset(0);
          }}
          ariaLabel="Confirm delete task"
        >
          <div className="dialog-header">
            <h2 style={{ fontSize: 17, color: 'var(--md-error)' }}>Delete task?</h2>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setConfirmAction(null);
                setSwipeOffset(0);
              }}
              aria-label="Close"
            >
              <Icon name="close" />
            </button>
          </div>
          <div className="dialog-body">
            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
              Delete <strong>{task.title}</strong>? You can still undo immediately after deleting.
            </p>
          </div>
          <div className="dialog-footer">
            <button
              type="button"
              className="btn btn-text btn-sm"
              onClick={() => {
                setConfirmAction(null);
                setSwipeOffset(0);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-filled btn-sm"
              style={{ background: 'var(--md-error)', color: 'var(--md-on-error)' }}
              onClick={() => handleConfirmDelete()}
            >
              <Icon name="delete" size={16} />
              Delete
            </button>
          </div>
        </ModalDialog>
      )}
    </div>
  );
};
