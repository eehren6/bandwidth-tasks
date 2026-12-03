import React, { useMemo } from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { buildMorningBriefing } from '../lib/morningBriefing';
import { getEffectiveTaskBandwidth } from '../lib/bandwidth';
import { getTaskPriority, PRIORITY_META } from '../lib/taskSorting';
import { formatFriendlyDate, formatTime12h, getTodayString } from '../lib/dateUtils';
import { getMetricTerminology } from '../config/terminology';
import { ModalDialog } from './ModalDialog';
import { Icon } from './Icon';

interface MorningBriefingDialogProps {
  onClose: () => void;
  onEditTask: (task: Task) => void;
}

export const MorningBriefingDialog: React.FC<MorningBriefingDialogProps> = ({
  onClose,
  onEditTask,
}) => {
  const { currentUser, visibleTasks, calendarEvents, dailyOverrides } = useAppStore();
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);
  const todayStr = getTodayString();

  const briefing = useMemo(
    () =>
      buildMorningBriefing({
        uid: currentUser.uid,
        todayStr,
        tasks: visibleTasks,
        calendarEvents,
        overrides: dailyOverrides,
        bandwidthSettings: currentUser.bandwidth,
      }),
    [currentUser, todayStr, visibleTasks, calendarEvents, dailyOverrides]
  );

  const firstName = currentUser.displayName.split(' ')[0] || 'there';
  const yesterdayBarPct = Math.min(
    100,
    Math.round((briefing.yesterday.completedPct / Math.max(1, briefing.yesterday.capacityPct)) * 100)
  );

  return (
    <ModalDialog onClose={onClose} ariaLabel="Daily Morning Briefing">
      <div className="dialog-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 12,
              background: 'var(--md-primary-container)',
              color: 'var(--md-on-primary-container)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="wb_sunny" size={20} filled />
          </div>
          <div>
            <h2 style={{ fontSize: 18 }}>Good morning, {firstName}</h2>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Daily Briefing · {formatFriendlyDate(todayStr)}
            </div>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>

      <div className="dialog-body">
        {/* Yesterday's Performance */}
        <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="insights" size={18} style={{ color: 'var(--md-success)' }} />
              Yesterday&apos;s Performance
            </div>
            <span className="bw-pill" style={{ fontSize: 12, maxWidth: '100%' }}>
              {briefing.yesterday.completedPct}% / {briefing.yesterday.capacityPct}% {metric.singular}
            </span>
          </div>
          <div
            style={{
              height: 8,
              borderRadius: 9999,
              background: 'var(--md-surface-container-highest)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${yesterdayBarPct}%`,
                height: '100%',
                borderRadius: 9999,
                background: 'var(--md-success)',
              }}
            />
          </div>
          <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', lineHeight: 1.45 }}>
            {briefing.yesterday.summaryLine}
          </div>
        </div>

        {/* Today's Agenda */}
        <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="today" size={18} style={{ color: 'var(--md-primary)' }} />
              Today ({briefing.today.openCount})
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {briefing.today.overdueCount > 0 && (
                <span
                  className="meta-badge"
                  style={{
                    background: 'var(--md-error-container)',
                    color: 'var(--md-on-error-container)',
                    fontWeight: 700,
                  }}
                >
                  {briefing.today.overdueCount} overdue
                </span>
              )}
              <span className="meta-badge">
                {briefing.today.plannedPct}% / {briefing.today.capacityPct}% planned
              </span>
            </div>
          </div>

          {briefing.today.openTasks.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)' }}>
              No tasks scheduled yet for today.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {briefing.today.openTasks.slice(0, 6).map((task) => {
                const pri = getTaskPriority(task);
                const pct = getEffectiveTaskBandwidth(task, currentUser.bandwidth);
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      onClose();
                      onEditTask(task);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--md-outline-variant)',
                      background: 'var(--md-surface-container-lowest)',
                      color: 'var(--md-on-surface)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {pri !== 'none' && (
                        <Icon
                          name="flag"
                          size={14}
                          filled
                          style={{ color: PRIORITY_META[pri].color, flexShrink: 0 }}
                        />
                      )}
                      <span
                        style={{
                          fontWeight: 600,
                          fontSize: 13,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {task.title}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      {task.scheduledTime && (
                        <span style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                          {formatTime12h(task.scheduledTime)}
                        </span>
                      )}
                      <span className="bw-pill" style={{ fontSize: 11, padding: '2px 7px' }}>
                        {pct}%
                      </span>
                    </div>
                  </button>
                );
              })}
              {briefing.today.openTasks.length > 6 && (
                <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)', paddingLeft: 4 }}>
                  +{briefing.today.openTasks.length - 6} more tasks scheduled for today
                </div>
              )}
            </div>
          )}
        </div>

        {/* Upcoming Next 3 Days */}
        {briefing.upcoming.next3DaysCount > 0 && (
          <div className="m3-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name="date_range" size={18} style={{ color: 'var(--md-tertiary)' }} />
              Coming Up Next ({briefing.upcoming.next3DaysCount})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {briefing.upcoming.topTasks.map((task) => (
                <div
                  key={task.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 12.5,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {task.title}
                  </span>
                  <span style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', flexShrink: 0 }}>
                    {task.scheduledDate ? formatFriendlyDate(task.scheduledDate) : ''}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="dialog-footer" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-filled" onClick={onClose}>
          Start My Day
        </button>
      </div>
    </ModalDialog>
  );
};
