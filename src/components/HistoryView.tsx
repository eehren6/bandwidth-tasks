import React, { useMemo } from 'react';
import { addDays, format } from 'date-fns';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { computeDailyBandwidthSummary } from '../lib/bandwidth';
import { getMetricTerminology } from '../config/terminology';
import { getTodayString, parseLocalDate, toLocalDateString } from '../lib/dateUtils';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface HistoryViewProps {
  onEditTask: (task: Task) => void;
}

export const HistoryView: React.FC<HistoryViewProps> = ({ onEditTask }) => {
  const { currentUser, visibleTasks, calendarEvents, dailyOverrides } = useAppStore();
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);

  const todayStr = getTodayString();
  const pastSevenDays = useMemo(() => {
    const today = parseLocalDate(todayStr);
    return Array.from({ length: 7 }, (_, i) => toLocalDateString(addDays(today, i - 6)));
  }, [todayStr]);

  const trendData = useMemo(() => {
    return pastSevenDays.map((dateStr) => {
      const override = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === dateStr);
      const summary = computeDailyBandwidthSummary({
        date: dateStr,
        uid: currentUser.uid,
        tasks: visibleTasks,
        calendarEvents,
        settings: currentUser.bandwidth,
        override,
      });
      return {
        dateStr,
        dayLabel: format(parseLocalDate(dateStr), 'EEE'),
        shortDate: format(parseLocalDate(dateStr), 'M/d'),
        summary,
      };
    });
  }, [pastSevenDays, dailyOverrides, currentUser, visibleTasks, calendarEvents]);

  const completedTasks = useMemo(() => {
    return visibleTasks
      .filter((t) => t.status === 'done' && t.assigneeId === currentUser.uid)
      .sort((a, b) => (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt));
  }, [visibleTasks, currentUser.uid]);

  const totalUsed7d = trendData.reduce((acc, d) => acc + d.summary.usedPct, 0);
  const avgUsed7d = Math.round(totalUsed7d / 7);

  return (
    <div className="content-container">
      {/* 7-Day Bandwidth Trend Card */}
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ fontSize: 19 }}>Past 7-Day {metric.singular} Trend</h2>
            <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
              Personal used {metric.lower} vs. daily capacity over the last week
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <span className="meta-badge">
              Avg used: <strong>{avgUsed7d}% / day</strong>
            </span>
            <span className="meta-badge">
              Completed: <strong>{completedTasks.length} total</strong>
            </span>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(7, 1fr)',
            gap: 8,
            alignItems: 'end',
            height: 148,
            paddingTop: 12,
          }}
        >
          {trendData.map(({ dateStr, dayLabel, shortDate, summary }) => {
            const maxScale = Math.max(summary.capacityPct, summary.usedPct, 100);
            const barHeightPct = Math.max(6, Math.round((summary.usedPct / maxScale) * 100));
            const capHeightPct = Math.round((summary.capacityPct / maxScale) * 100);
            const isToday = dateStr === getTodayString();

            return (
              <div
                key={dateStr}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  height: '100%',
                }}
              >
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--md-on-surface-variant)' }}>
                  {summary.usedPct}%
                </span>
                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    maxWidth: 42,
                    flex: 1,
                    borderRadius: 10,
                    background: 'var(--md-surface-container)',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'flex-end',
                  }}
                  title={`${dayLabel} ${shortDate}: ${summary.usedPct}% used / ${summary.capacityPct}% capacity`}
                >
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: `${capHeightPct}%`,
                      borderTop: '1.5px dashed var(--md-outline)',
                      opacity: 0.6,
                    }}
                  />
                  <div
                    style={{
                      width: '100%',
                      height: `${summary.usedPct > 0 ? barHeightPct : 0}%`,
                      background: isToday ? 'var(--md-primary)' : 'var(--md-primary-container)',
                      borderTop:
                        summary.usedPct > 0 && !isToday ? '2px solid var(--md-primary)' : undefined,
                      borderRadius: '8px 8px 0 0',
                      transition: 'height 0.3s ease',
                    }}
                  />
                </div>
                <div style={{ textAlign: 'center', lineHeight: 1.2 }}>
                  <div style={{ fontSize: 11.5, fontWeight: isToday ? 700 : 600 }}>{dayLabel}</div>
                  <div style={{ fontSize: 10, color: 'var(--md-on-surface-variant)' }}>{shortDate}</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Completed Archive */}
      <section>
        <div className="section-header">
          <h3 className="section-title">
            <Icon name="history" size={20} style={{ color: 'var(--md-success)' }} />
            Completed Tasks Archive ({completedTasks.length})
          </h3>
          <span style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
            Click checkmark to restore or green % pill to edit actual effort
          </span>
        </div>

        {completedTasks.length === 0 ? (
          <div className="m3-card" style={{ textAlign: 'center', padding: 30 }}>
            No completed tasks yet. Once you finish tasks, your history &amp; actual effort log appear here.
          </div>
        ) : (
          <div className="task-list-stack">
            {completedTasks.map((t) => (
              <TaskCard key={t.id} task={t} onEdit={onEditTask} showDateBadge />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
