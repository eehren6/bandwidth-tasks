import React from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { computeDailyBandwidthSummary } from '../lib/bandwidth';
import { formatFriendlyDate, getNextSevenDays, getTodayString } from '../lib/dateUtils';
import { getMetricTerminology } from '../config/terminology';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface UpcomingViewProps {
  onEditTask: (task: Task) => void;
  onOpenNewTask: (prefill?: { scheduledDate?: string }) => void;
}

export const UpcomingView: React.FC<UpcomingViewProps> = ({ onEditTask, onOpenNewTask }) => {
  const { currentUser, visibleTasks, calendarEvents, dailyOverrides } = useAppStore();

  const days = getNextSevenDays(getTodayString());
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);

  const unscheduledTasks = visibleTasks.filter(
    (t) => t.status === 'todo' && !t.scheduledDate && t.assigneeId === currentUser.uid
  );

  return (
    <div className="content-container">
      <div className="section-header" style={{ flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 20 }}>Your 7-Day {metric.singular} Forecast</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
            Spot heavy days ahead and balance tasks across your week.
          </p>
        </div>
      </div>

      {/* 7-Day Personal Capacity Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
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
          const fillPct = Math.min(
            100,
            Math.round((summary.totalExpectedPct / Math.max(summary.capacityPct, 1)) * 100)
          );
          const barColor =
            summary.status === 'overloaded'
              ? 'var(--md-error)'
              : summary.status === 'near_limit'
              ? 'var(--md-warning)'
              : 'var(--md-primary)';

          return (
            <div
              key={dayStr}
              className="m3-card elevated"
              style={{
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                borderColor:
                  summary.status === 'overloaded' ? 'var(--md-error)' : 'var(--md-outline-variant)',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700 }}>{formatFriendlyDate(dayStr)}</div>
              <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--font-display)' }}>
                {summary.totalExpectedPct}%
                <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--md-on-surface-variant)' }}>
                  /{summary.capacityPct}%
                </span>
              </div>
              <div className="bw-bar-track" style={{ height: 6 }}>
                <div style={{ width: `${fillPct}%`, height: '100%', background: barColor }} />
              </div>
              <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                {summary.todoCount} left • {summary.completedCount} done
              </div>
            </div>
          );
        })}
      </div>

      {/* Per-Day Task Sections */}
      {days.map((dayStr) => {
        const dayTasks = visibleTasks.filter(
          (t) => t.scheduledDate === dayStr && t.assigneeId === currentUser.uid
        );
        return (
          <section key={dayStr}>
            <div className="section-header">
              <h3 className="section-title">
                <Icon name="calendar_today" size={18} style={{ color: 'var(--md-primary)' }} />
                {formatFriendlyDate(dayStr)}
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--md-on-surface-variant)' }}>
                  ({dayStr})
                </span>
              </h3>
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
                }}
              >
                No tasks scheduled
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
