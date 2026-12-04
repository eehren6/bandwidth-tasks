import React, { useState } from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import {
  computeDailyBandwidthSummary,
  getCalendarEventBandwidth,
  isActionableTask,
} from '../lib/bandwidth';
import { formatFriendlyDate, formatTime12h, getNextSevenDays, getTodayString } from '../lib/dateUtils';
import { sortTasks } from '../lib/taskSorting';
import { openExternalUrl } from '../lib/androidBridge';
import { getCalendarEventOpenUrl } from '../lib/googleCalendar';
import { getMetricTerminology } from '../config/terminology';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface UpcomingViewProps {
  onEditTask: (task: Task) => void;
  onOpenNewTask: (prefill?: { scheduledDate?: string }) => void;
}

export const UpcomingView: React.FC<UpcomingViewProps> = ({ onEditTask, onOpenNewTask }) => {
  const {
    currentUser,
    visibleTasks,
    calendarEvents,
    dailyOverrides,
    toggleCalendarEventIncluded,
  } = useAppStore();

  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const days = getNextSevenDays(getTodayString());
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);
  const sortMode = currentUser.dashboard.defaultTaskSort ?? 'time_asc';

  const unscheduledTasks = visibleTasks.filter(
    (t) =>
      t.status === 'todo' &&
      !t.isSomeday &&
      !t.scheduledDate &&
      isActionableTask(t) &&
      t.assigneeId === currentUser.uid
  );

  const getDayTasks = (dayStr: string) =>
    sortTasks(
      visibleTasks.filter(
        (t) =>
          t.scheduledDate === dayStr &&
          !t.isSomeday &&
          t.assigneeId === currentUser.uid &&
          isActionableTask(t)
      ),
      sortMode,
      currentUser.bandwidth
    );

  const getDayCalendarEvents = (dayStr: string) =>
    calendarEvents
      .filter((ev) => ev.uid === currentUser.uid && ev.date === dayStr && !ev.isAppManagedTask)
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

  // Focused Single-Day View when user clicks any day card in the 7-day forecast
  if (selectedDay) {
    const dayIdx = days.indexOf(selectedDay);
    const override = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === selectedDay);
    const summary = computeDailyBandwidthSummary({
      date: selectedDay,
      uid: currentUser.uid,
      tasks: visibleTasks,
      calendarEvents,
      settings: currentUser.bandwidth,
      override,
    });
    const dayTasks = getDayTasks(selectedDay);
    const openDayTasks = dayTasks.filter((t) => t.status === 'todo');
    const doneDayTasks = dayTasks.filter((t) => t.status === 'done');
    const dayEvents = getDayCalendarEvents(selectedDay);

    const denom = Math.max(summary.capacityPct, summary.totalExpectedPct, 1);
    const usedWidth = Math.min(100, (summary.usedPct / denom) * 100);
    const tasksWidth = Math.min(100 - usedWidth, (summary.expectedTasksPct / denom) * 100);
    const calWidth = Math.min(100 - usedWidth - tasksWidth, (summary.calendarEventsPct / denom) * 100);
    const taskBarColor =
      summary.status === 'overloaded'
        ? 'var(--md-error)'
        : summary.status === 'near_limit'
        ? 'var(--md-warning)'
        : 'var(--md-primary)';

    return (
      <div className="content-container">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <button
            type="button"
            className="btn btn-tonal btn-sm"
            onClick={() => setSelectedDay(null)}
          >
            <Icon name="arrow_back" size={16} />
            Back to 7-Day
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="icon-btn"
              disabled={dayIdx <= 0}
              onClick={() => dayIdx > 0 && setSelectedDay(days[dayIdx - 1])}
              aria-label="Previous day"
              title="Previous day"
            >
              <Icon name="chevron_left" />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={dayIdx < 0 || dayIdx >= days.length - 1}
              onClick={() => dayIdx >= 0 && dayIdx < days.length - 1 && setSelectedDay(days[dayIdx + 1])}
              aria-label="Next day"
              title="Next day"
            >
              <Icon name="chevron_right" />
            </button>
            <button
              type="button"
              className="btn btn-filled btn-sm"
              onClick={() => onOpenNewTask({ scheduledDate: selectedDay })}
            >
              <Icon name="add" size={16} />
              Add Task
            </button>
          </div>
        </div>

        {/* Focused Day Bandwidth Summary */}
        <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 style={{ fontSize: 20 }}>{formatFriendlyDate(selectedDay)}</h2>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>{selectedDay}</div>
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, fontFamily: 'var(--font-display)' }}>
              {summary.totalExpectedPct}%
              <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--md-on-surface-variant)' }}>
                {' '}/ {summary.capacityPct}% {metric.singular}
              </span>
            </div>
          </div>

          <div className="bw-bar-track" style={{ height: 10, display: 'flex', overflow: 'hidden' }}>
            {usedWidth > 0 && (
              <div style={{ width: `${usedWidth}%`, height: '100%', background: 'var(--md-success)' }} />
            )}
            {tasksWidth > 0 && (
              <div style={{ width: `${tasksWidth}%`, height: '100%', background: taskBarColor }} />
            )}
            {calWidth > 0 && (
              <div style={{ width: `${calWidth}%`, height: '100%', background: '#7c4dff' }} />
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <span className="meta-badge">
              <Icon name="check_circle" size={13} style={{ color: 'var(--md-success)' }} />
              Done: {summary.usedPct}% ({summary.completedCount})
            </span>
            <span className="meta-badge">
              <Icon name="checklist" size={13} style={{ color: taskBarColor }} />
              Tasks: {summary.expectedTasksPct}% ({summary.todoCount})
            </span>
            <span className="meta-badge">
              <Icon name="event" size={13} style={{ color: '#7c4dff' }} />
              Calendar: {summary.calendarEventsPct}% ({summary.includedCalendarEventCount})
            </span>
          </div>
        </section>

        {/* Open Tasks for Selected Day */}
        <section>
          <div className="section-header">
            <h3 className="section-title">
              <Icon name="checklist" size={18} style={{ color: 'var(--md-primary)' }} />
              Tasks ({openDayTasks.length})
            </h3>
          </div>
          {openDayTasks.length === 0 ? (
            <div className="m3-card" style={{ textAlign: 'center', padding: 24 }}>
              <div style={{ fontWeight: 600 }}>No open tasks scheduled for {formatFriendlyDate(selectedDay)}</div>
              <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)', marginTop: 4 }}>
                {summary.calendarEventsPct > 0
                  ? `This day's ${summary.calendarEventsPct}% ${metric.singular} comes from Calendar events below.`
                  : 'Tap Add Task above to schedule something for this day.'}
              </div>
            </div>
          ) : (
            <div className="task-list-stack">
              {openDayTasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEditTask} />
              ))}
            </div>
          )}
        </section>

        {/* Completed Tasks for Selected Day */}
        {doneDayTasks.length > 0 && (
          <section>
            <div className="section-header">
              <h3 className="section-title">
                <Icon name="task_alt" size={18} style={{ color: 'var(--md-success)' }} />
                Completed ({doneDayTasks.length})
              </h3>
            </div>
            <div className="task-list-stack">
              {doneDayTasks.map((t) => (
                <TaskCard key={t.id} task={t} onEdit={onEditTask} />
              ))}
            </div>
          </section>
        )}

        {/* Calendar Events for Selected Day */}
        {dayEvents.length > 0 && (
          <section>
            <div className="section-header">
              <h3 className="section-title">
                <Icon name="event" size={18} style={{ color: '#7c4dff' }} />
                Calendar Events ({dayEvents.length})
              </h3>
            </div>
            <div className="task-list-stack">
              {dayEvents.map((ev) => {
                const evPct = getCalendarEventBandwidth(ev, currentUser.bandwidth);
                return (
                  <div
                    key={ev.id}
                    className="m3-card"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                      opacity: ev.excludeFromBandwidth ? 0.6 : 1,
                    }}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => void openExternalUrl(getCalendarEventOpenUrl(ev))}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          void openExternalUrl(getCalendarEventOpenUrl(ev));
                        }
                      }}
                      title={`Open "${ev.title}" in ${ev.calendarName || 'Calendar'}`}
                      aria-label={`Open "${ev.title}" in ${ev.calendarName || 'Calendar'}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        minWidth: 0,
                        flex: '1 1 180px',
                        cursor: 'pointer',
                      }}
                    >
                      <Icon name="event" size={18} style={{ color: '#7c4dff', flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13.5, overflowWrap: 'break-word' }}>
                          {ev.title}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
                          {ev.startTime ? `${formatTime12h(ev.startTime)}–${formatTime12h(ev.endTime)}` : 'All day'}
                          {ev.calendarName ? ` · ${ev.calendarName}` : ''}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="bw-pill" style={{ fontSize: 12 }}>
                        {ev.excludeFromBandwidth ? '0% (Ignored)' : `${evPct}%`}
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
      </div>
    );
  }

  return (
    <div className="content-container">
      <div className="section-header" style={{ flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Your 7-Day {metric.singular} Forecast</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
            Tap any day to view its tasks and calendar events, or balance your week.
          </p>
        </div>
      </div>

      {/* 7-Day Personal Capacity Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
          gap: 10,
        }}
      >
        {days.map((dayStr) => {
          const override = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === dayStr);
          const summary = computeDailyBandwidthSummary({
            date: dayStr,
            uid: currentUser.uid,
            tasks: visibleTasks,
            calendarEvents,
            settings: currentUser.bandwidth,
            override,
          });
          const denom = Math.max(summary.capacityPct, summary.totalExpectedPct, 1);
          const usedWidth = Math.min(100, (summary.usedPct / denom) * 100);
          const tasksWidth = Math.min(100 - usedWidth, (summary.expectedTasksPct / denom) * 100);
          const calWidth = Math.min(
            100 - usedWidth - tasksWidth,
            (summary.calendarEventsPct / denom) * 100
          );
          const barColor =
            summary.status === 'overloaded'
              ? 'var(--md-error)'
              : summary.status === 'near_limit'
              ? 'var(--md-warning)'
              : 'var(--md-primary)';

          return (
            <button
              key={dayStr}
              type="button"
              className="m3-card elevated"
              onClick={() => setSelectedDay(dayStr)}
              aria-label={`View tasks and events for ${formatFriendlyDate(dayStr)}`}
              style={{
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
                textAlign: 'left',
                cursor: 'pointer',
                color: 'inherit',
                borderColor:
                  summary.status === 'overloaded' ? 'var(--md-error)' : 'var(--md-outline-variant)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 700 }}>{formatFriendlyDate(dayStr)}</span>
                <Icon name="chevron_right" size={15} style={{ color: 'var(--md-on-surface-variant)' }} />
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-display)' }}>
                {summary.totalExpectedPct}%
                <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--md-on-surface-variant)' }}>
                  /{summary.capacityPct}%
                </span>
              </div>
              <div className="bw-bar-track" style={{ height: 6, display: 'flex', overflow: 'hidden' }}>
                {usedWidth > 0 && (
                  <div style={{ width: `${usedWidth}%`, height: '100%', background: 'var(--md-success)' }} />
                )}
                {tasksWidth > 0 && (
                  <div style={{ width: `${tasksWidth}%`, height: '100%', background: barColor }} />
                )}
                {calWidth > 0 && (
                  <div style={{ width: `${calWidth}%`, height: '100%', background: '#7c4dff' }} />
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                {summary.todoCount} left • {summary.completedCount} done
              </div>
              {summary.includedCalendarEventCount > 0 && (
                <div
                  style={{
                    fontSize: 11,
                    color: '#7c4dff',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <Icon name="event" size={12} />
                  {summary.includedCalendarEventCount}{' '}
                  {summary.includedCalendarEventCount === 1 ? 'event' : 'events'} ({summary.calendarEventsPct}%)
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Per-Day Task Sections */}
      {days.map((dayStr) => {
        const dayTasks = getDayTasks(dayStr);
        const dayEvents = getDayCalendarEvents(dayStr);
        return (
          <section key={dayStr}>
            <div className="section-header">
              <button
                type="button"
                className="btn btn-text btn-sm"
                style={{ padding: '4px 6px', fontSize: 14, fontWeight: 700, color: 'var(--md-on-surface)' }}
                onClick={() => setSelectedDay(dayStr)}
              >
                <Icon name="calendar_today" size={18} style={{ color: 'var(--md-primary)' }} />
                {formatFriendlyDate(dayStr)}
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--md-on-surface-variant)' }}>
                  ({dayStr})
                </span>
                {dayEvents.length > 0 && (
                  <span className="meta-badge" style={{ color: '#7c4dff' }}>
                    <Icon name="event" size={12} />
                    {dayEvents.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="btn btn-text btn-sm"
                onClick={() => onOpenNewTask({ scheduledDate: dayStr })}
              >
                <Icon name="add" size={16} />
                Add task
              </button>
            </div>
            {dayTasks.length === 0 ? (
              <div
                style={{
                  padding: '12px 16px',
                  borderRadius: 12,
                  border: '1px dashed var(--md-outline-variant)',
                  fontSize: 13,
                  color: 'var(--md-on-surface-variant)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span>
                  {dayEvents.length > 0
                    ? `No tasks scheduled · ${dayEvents.length} calendar ${dayEvents.length === 1 ? 'event' : 'events'}`
                    : 'No tasks scheduled'}
                </span>
                {dayEvents.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-text btn-sm"
                    onClick={() => setSelectedDay(dayStr)}
                  >
                    View events
                  </button>
                )}
              </div>
            ) : (
              <div className="task-list-stack">
                {dayTasks.map((t) => (
                  <TaskCard key={t.id} task={t} onEdit={onEditTask} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {unscheduledTasks.length > 0 && (
        <section>
          <div className="section-header">
            <h3 className="section-title">
              <Icon name="inbox" size={18} />
              Unscheduled Backlog ({unscheduledTasks.length})
            </h3>
          </div>
          <div className="task-list-stack">
            {unscheduledTasks.map((t) => (
              <TaskCard key={t.id} task={t} onEdit={onEditTask} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
