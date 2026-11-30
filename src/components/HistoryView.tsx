import React, { useMemo, useState } from 'react';
import { Task } from '../types/models';
import { useAppStore } from '../data/store';
import { getMetricTerminology } from '../config/terminology';
import { getTodayString } from '../lib/dateUtils';
import {
  computeHistoryAnalytics,
  HistoryBarTone,
  HistoryRangeDays,
} from '../lib/historyAnalytics';
import { TaskCard } from './TaskCard';
import { Icon } from './Icon';

interface HistoryViewProps {
  onEditTask: (task: Task) => void;
}

const RANGE_OPTIONS: { days: HistoryRangeDays; label: string }[] = [
  { days: 7, label: '7D' },
  { days: 30, label: '30D' },
  { days: 90, label: '90D' },
];

function getToneColor(tone: HistoryBarTone): string {
  if (tone === 'goal') return 'var(--md-success)';
  if (tone === 'over') return 'var(--md-error)';
  return 'var(--md-primary)';
}

export const HistoryView: React.FC<HistoryViewProps> = ({ onEditTask }) => {
  const { currentUser, visibleLists, visibleTasks, calendarEvents, dailyOverrides } = useAppStore();
  const metric = getMetricTerminology(currentUser.bandwidth.metricName);

  const [rangeDays, setRangeDays] = useState<HistoryRangeDays>(7);
  const [selectedBucketId, setSelectedBucketId] = useState<string | null>(null);
  const [archiveScope, setArchiveScope] = useState<'range' | 'all'>('range');

  const todayStr = getTodayString();

  const analytics = useMemo(
    () =>
      computeHistoryAnalytics({
        rangeDays,
        todayStr,
        uid: currentUser.uid,
        tasks: visibleTasks,
        calendarEvents,
        lists: visibleLists,
        settings: currentUser.bandwidth,
        dailyOverrides,
      }),
    [rangeDays, todayStr, currentUser.uid, visibleTasks, calendarEvents, visibleLists, currentUser.bandwidth, dailyOverrides]
  );

  const maxChartScale = useMemo(() => {
    const peak = analytics.chartBuckets.reduce(
      (max, b) => Math.max(max, b.totalUsedPct, b.capacityPct),
      100
    );
    return Math.max(100, peak);
  }, [analytics.chartBuckets]);

  const activeBucket = useMemo(() => {
    if (selectedBucketId) {
      const found = analytics.chartBuckets.find((b) => b.id === selectedBucketId);
      if (found) return found;
    }
    return analytics.chartBuckets[analytics.chartBuckets.length - 1] || null;
  }, [analytics.chartBuckets, selectedBucketId]);

  const displayedArchiveTasks =
    archiveScope === 'range' ? analytics.completedTasksInRange : analytics.allCompletedTasks;

  const includeCal = currentUser.bandwidth.includeCalendarEvents;

  return (
    <div className="content-container">
      {/* Header + 7D / 30D / 90D Range Switcher */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div>
          <h2 style={{ fontSize: 20 }}>Personal {metric.singular} Analytics</h2>
          <div style={{ fontSize: 12.5, color: 'var(--md-on-surface-variant)' }}>
            Strictly private to you · {rangeDays === 90 ? 'Weekly averages over 90 days' : `Past ${rangeDays} days`}
          </div>
        </div>

        <div
          role="group"
          aria-label="History time range"
          style={{ display: 'inline-flex', gap: 6 }}
        >
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.days}
              type="button"
              aria-pressed={rangeDays === opt.days}
              className={`chip ${rangeDays === opt.days ? 'selected' : ''}`}
              onClick={() => {
                setRangeDays(opt.days);
                setSelectedBucketId(null);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Summary KPI Cards */}
      <section
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 10,
        }}
      >
        <div className="m3-card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            Avg Daily {metric.singular}
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2, color: 'var(--md-primary)' }}>
            {analytics.kpis.avgDailyTotalPct}%
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            {includeCal && analytics.kpis.avgCalendarPct > 0
              ? `${analytics.kpis.avgTasksPct}% tasks + ${analytics.kpis.avgCalendarPct}% cal`
              : `vs. ${analytics.kpis.avgCapacityPct}% avg cap`}
          </div>
        </div>

        <div className="m3-card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            Sweet-Spot Days (≥90%)
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2, color: 'var(--md-success)' }}>
            {analytics.kpis.goalDaysCount}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            Hit 90–100% of daily cap
          </div>
        </div>

        <div className="m3-card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            Over-Capacity Days
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 700,
              marginTop: 2,
              color: analytics.kpis.overCapacityDaysCount > 0 ? 'var(--md-error)' : 'var(--md-on-surface)',
            }}
          >
            {analytics.kpis.overCapacityDaysCount}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            Exceeded daily cap in {rangeDays}D
          </div>
        </div>

        <div className="m3-card" style={{ padding: '12px 14px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}>
            Tasks Completed
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 2 }}>
            {analytics.kpis.completedTasksCount}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)', marginTop: 2 }}>
            {analytics.kpis.totalCompletedTaskPct}% total {metric.lower}
          </div>
        </div>
      </section>

      {/* 2. Stacked Color-Coded Trend Chart */}
      <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            <h3 style={{ fontSize: 16.5 }}>
              {rangeDays === 90 ? '13-Week' : `${rangeDays}-Day`} {metric.singular} vs. Capacity
            </h3>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Tap any bar to inspect tasks &amp; calendar meetings
            </div>
          </div>

          {/* Legend */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11.5 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--md-primary)' }} />
              Calm
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--md-success)' }} />
              Goal (90–100%)
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--md-error)' }} />
              Over cap
            </span>
            {includeCal && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--md-tertiary)' }} />
                Calendar
              </span>
            )}
          </div>
        </div>

        {/* Bars Row */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${analytics.chartBuckets.length}, minmax(0, 1fr))`,
            gap: rangeDays === 30 ? 3 : 6,
            alignItems: 'end',
            height: 170,
            paddingTop: 10,
          }}
        >
          {analytics.chartBuckets.map((bucket) => {
            const taskHeightPct = Math.round((bucket.tasksPct / maxChartScale) * 100);
            const calHeightPct = Math.round((bucket.calendarPct / maxChartScale) * 100);
            const capHeightPct = Math.min(100, Math.round((bucket.capacityPct / maxChartScale) * 100));
            const isSelected = activeBucket?.id === bucket.id;
            const taskColor = getToneColor(bucket.tone);

            return (
              <div
                key={bucket.id}
                role="button"
                tabIndex={0}
                aria-label={`${bucket.detailTitle}: ${bucket.totalUsedPct}% used out of ${bucket.capacityPct}% capacity`}
                onClick={() => setSelectedBucketId(bucket.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedBucketId(bucket.id);
                  }
                }}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 4,
                  height: '100%',
                  cursor: 'pointer',
                  minWidth: 0,
                }}
              >
                {rangeDays === 7 && (
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      color: isSelected ? 'var(--md-on-surface)' : 'var(--md-on-surface-variant)',
                    }}
                  >
                    {bucket.totalUsedPct}%
                  </span>
                )}

                <div
                  style={{
                    position: 'relative',
                    width: '100%',
                    maxWidth: rangeDays === 7 ? 44 : 26,
                    flex: 1,
                    borderRadius: rangeDays === 30 ? 5 : 8,
                    background: 'var(--md-surface-container)',
                    outline: isSelected ? '2px solid var(--md-on-surface)' : 'none',
                    outlineOffset: 1,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                  }}
                >
                  {/* Capacity dashed reference line */}
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      bottom: `${capHeightPct}%`,
                      borderTop: '1.5px dashed var(--md-outline)',
                      opacity: 0.65,
                      pointerEvents: 'none',
                      zIndex: 2,
                    }}
                  />

                  {/* Top stacked segment: Calendar Meetings */}
                  {calHeightPct > 0 && (
                    <div
                      style={{
                        width: '100%',
                        height: `${calHeightPct}%`,
                        background: 'var(--md-tertiary)',
                        opacity: 0.85,
                        transition: 'height 0.25s ease',
                      }}
                    />
                  )}

                  {/* Bottom stacked segment: Completed Tasks */}
                  {taskHeightPct > 0 && (
                    <div
                      style={{
                        width: '100%',
                        height: `${taskHeightPct}%`,
                        background: taskColor,
                        transition: 'height 0.25s ease',
                      }}
                    />
                  )}
                </div>

                <div
                  style={{
                    textAlign: 'center',
                    lineHeight: 1.15,
                    minHeight: rangeDays === 7 ? 26 : 14,
                    width: '100%',
                    overflow: 'visible',
                  }}
                >
                  <div
                    style={{
                      fontSize: rangeDays === 30 ? 9.5 : 11,
                      fontWeight: bucket.isCurrent || isSelected ? 700 : 500,
                      color: isSelected ? 'var(--md-on-surface)' : 'var(--md-on-surface-variant)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {bucket.shortLabel}
                  </div>
                  {bucket.subLabel && (
                    <div style={{ fontSize: 9.5, color: 'var(--md-on-surface-variant)' }}>
                      {bucket.subLabel}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Selected Day / Week Inspector Bar */}
        {activeBucket && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--md-surface-container-low)',
              border: '1px solid var(--md-outline-variant)',
              fontSize: 12.5,
            }}
          >
            <div style={{ fontWeight: 700 }}>{activeBucket.detailTitle}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, color: 'var(--md-on-surface-variant)' }}>
              <span>
                Total: <strong style={{ color: 'var(--md-on-surface)' }}>{activeBucket.totalUsedPct}%</strong> /{' '}
                {activeBucket.capacityPct}% cap
              </span>
              <span>
                Tasks: <strong>{activeBucket.tasksPct}%</strong> ({activeBucket.completedCount})
              </span>
              {includeCal && (
                <span>
                  Calendar: <strong>{activeBucket.calendarPct}%</strong> ({activeBucket.calendarCount})
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 3. Where Your Bandwidth Goes (By List & By Complexity) */}
      <div className="grid-2">
        {/* Breakdown by List */}
        <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h3 style={{ fontSize: 16 }}>Where {metric.singular} Goes — By List</h3>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Share of completed task {metric.lower} over the past {rangeDays} days
            </div>
          </div>

          {analytics.listBreakdown.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--md-on-surface-variant)', padding: '14px 0' }}>
              Complete tasks in this {rangeDays}-day window to see your list breakdown.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {analytics.listBreakdown.map((item) => (
                <div key={item.listId} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 13,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, minWidth: 0 }}>
                      <Icon name={item.icon} size={16} style={{ color: item.color }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.name}
                      </span>
                      <span style={{ fontSize: 11.5, fontWeight: 400, color: 'var(--md-on-surface-variant)' }}>
                        ({item.taskCount})
                      </span>
                    </span>
                    <span style={{ fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                      {item.totalPct}% · {item.sharePct}%
                    </span>
                  </div>
                  <div
                    style={{
                      height: 8,
                      borderRadius: 999,
                      background: 'var(--md-surface-container-high)',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${Math.max(item.totalPct > 0 ? 4 : 0, item.sharePct)}%`,
                        height: '100%',
                        borderRadius: 999,
                        background: item.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Breakdown by Complexity */}
        <section className="m3-card elevated" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <h3 style={{ fontSize: 16 }}>By Task Complexity</h3>
            <div style={{ fontSize: 12, color: 'var(--md-on-surface-variant)' }}>
              Energy mix across Low, Medium, High, and Draining work
            </div>
          </div>

          {/* Stacked multi-segment bar */}
          <div
            style={{
              display: 'flex',
              height: 14,
              borderRadius: 999,
              overflow: 'hidden',
              background: 'var(--md-surface-container-high)',
            }}
          >
            {analytics.complexityBreakdown.map((slice) =>
              slice.totalPct > 0 ? (
                <div
                  key={slice.level}
                  title={`${slice.label}: ${slice.totalPct}% (${slice.sharePct}%)`}
                  style={{
                    width: `${Math.max(4, slice.sharePct)}%`,
                    background: slice.color,
                  }}
                />
              ) : null
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {analytics.complexityBreakdown.map((slice) => (
              <div
                key={slice.level}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 13,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: slice.color,
                      display: 'inline-block',
                    }}
                  />
                  <Icon name={slice.icon} size={15} style={{ color: slice.color }} />
                  <span style={{ fontWeight: 600 }}>{slice.label}</span>
                  <span style={{ fontSize: 11.5, color: 'var(--md-on-surface-variant)' }}>
                    ({slice.taskCount} {slice.taskCount === 1 ? 'task' : 'tasks'})
                  </span>
                </span>
                <span style={{ fontSize: 12, fontWeight: 700 }}>
                  {slice.totalPct}% ({slice.sharePct}%)
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* 4. Completed Archive */}
      <section>
        <div className="section-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <h3 className="section-title">
            <Icon name="history" size={20} style={{ color: 'var(--md-success)' }} />
            Completed Tasks ({displayedArchiveTasks.length})
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              aria-pressed={archiveScope === 'range'}
              className={`chip ${archiveScope === 'range' ? 'selected' : ''}`}
              onClick={() => setArchiveScope('range')}
            >
              Past {rangeDays}D ({analytics.completedTasksInRange.length})
            </button>
            <button
              type="button"
              aria-pressed={archiveScope === 'all'}
              className={`chip ${archiveScope === 'all' ? 'selected' : ''}`}
              onClick={() => setArchiveScope('all')}
            >
              All Time ({analytics.allCompletedTasks.length})
            </button>
          </div>
        </div>

        {displayedArchiveTasks.length === 0 ? (
          <div className="m3-card" style={{ textAlign: 'center', padding: 30 }}>
            No completed tasks in this window yet. Finish tasks to build your {metric.lower} history!
          </div>
        ) : (
          <div className="task-list-stack">
            {displayedArchiveTasks.map((t) => (
              <TaskCard key={t.id} task={t} onEdit={onEditTask} showDateBadge showListBadge />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
