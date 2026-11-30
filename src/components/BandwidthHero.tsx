import React, { useState } from 'react';
import { useAppStore } from '../data/store';
import {
  computeDailyBandwidthSummary,
  getEffectiveTaskBandwidth,
  isActionableTask,
} from '../lib/bandwidth';
import { getMetricTerminology } from '../config/terminology';
import { getTodayString } from '../lib/dateUtils';
import { Icon } from './Icon';

interface BandwidthHeroProps {
  dateStr?: string;
}

export const BandwidthHero: React.FC<BandwidthHeroProps> = ({ dateStr = getTodayString() }) => {
  const {
    currentUser,
    visibleTasks,
    calendarEvents,
    dailyOverrides,
    setDailyCapacityOverride,
    pushTaskToTomorrow,
  } = useAppStore();

  const [editingCapacity, setEditingCapacity] = useState(false);
  const [customCapInput, setCustomCapInput] = useState('60');

  const metric = getMetricTerminology(currentUser.bandwidth.metricName);

  const myOverride = dailyOverrides.find(
    (o) => o.uid === currentUser.uid && o.date === dateStr
  );

  const mySummary = computeDailyBandwidthSummary({
    date: dateStr,
    uid: currentUser.uid,
    tasks: visibleTasks,
    calendarEvents,
    settings: currentUser.bandwidth,
    override: myOverride,
  });

  const myTodayTodos = visibleTasks
    .filter(
      (t) =>
        t.assigneeId === currentUser.uid &&
        t.scheduledDate === dateStr &&
        t.status === 'todo' &&
        isActionableTask(t)
    )
    .sort(
      (a, b) =>
        getEffectiveTaskBandwidth(b, currentUser.bandwidth) -
        getEffectiveTaskBandwidth(a, currentUser.bandwidth)
    );

  const scaleMax = Math.max(mySummary.capacityPct, mySummary.totalExpectedPct, 100);
  const usedWidth = Math.min(100, (mySummary.usedPct / scaleMax) * 100);
  const tasksWidth = Math.min(100 - usedWidth, (mySummary.expectedTasksPct / scaleMax) * 100);
  const calWidth = Math.min(
    100 - usedWidth - tasksWidth,
    (mySummary.calendarEventsPct / scaleMax) * 100
  );

  const toggleLowEnergy = () => {
    if (myOverride) {
      setDailyCapacityOverride(dateStr, null);
    } else {
      setDailyCapacityOverride(dateStr, 60, 'Low-Energy Day');
    }
  };

  const applyCustomCapacity = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(customCapInput);
    if (!Number.isNaN(num) && num >= 10 && num <= 200) {
      setDailyCapacityOverride(dateStr, num, num <= 70 ? 'Low-Energy Day' : 'Custom Capacity');
      setEditingCapacity(false);
    }
  };

  return (
    <div className="bw-hero-grid single">
      <section className={`bw-hero-card status-${mySummary.status}`}>
        <div className="bw-hero-top">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span
                className="field-label"
                style={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}
              >
                Your Daily {metric.singular}
              </span>
              {myOverride && (
                <span className="meta-badge private">
                  <Icon name="battery_3_bar" size={14} />
                  {myOverride.label}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, flexWrap: 'wrap' }}>
              <span className="bw-big-number">{mySummary.totalExpectedPct}%</span>
              <span className="bw-big-denom">/ {mySummary.capacityPct}% capacity</span>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
            }}
          >
            <button
              type="button"
              className={`chip ${myOverride ? 'selected' : ''}`}
              onClick={toggleLowEnergy}
              title="Toggle a 60% low-energy day cap"
              style={{
                padding: '3px 8px',
                fontSize: 11.5,
                gap: 4,
                whiteSpace: 'nowrap',
                color: myOverride ? undefined : 'var(--md-on-surface-variant)',
                borderColor: myOverride ? undefined : 'var(--md-outline-variant)',
              }}
            >
              <Icon name="self_improvement" size={14} />
              {myOverride ? 'Reset' : 'Low energy'}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setCustomCapInput(String(mySummary.capacityPct));
                setEditingCapacity((v) => !v);
              }}
              aria-label="Set custom capacity for today"
              title="Set custom capacity for today"
            >
              <Icon name="tune" size={18} />
            </button>
          </div>
        </div>

        {editingCapacity && (
          <form
            onSubmit={applyCustomCapacity}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 12px',
              borderRadius: 12,
              background: 'var(--md-surface-container)',
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>Today&apos;s cap %:</span>
            <input
              type="number"
              min={10}
              max={200}
              value={customCapInput}
              onChange={(e) => setCustomCapInput(e.target.value)}
              className="m3-input"
              style={{ width: 84, padding: '6px 10px' }}
            />
            <button type="submit" className="btn btn-filled btn-sm">
              Apply
            </button>
            {myOverride && (
              <button
                type="button"
                className="btn btn-text btn-sm"
                onClick={() => {
                  setDailyCapacityOverride(dateStr, null);
                  setEditingCapacity(false);
                }}
              >
                Default
              </button>
            )}
          </form>
        )}

        <div>
          <div
            className="bw-bar-track"
            role="progressbar"
            aria-valuenow={mySummary.totalExpectedPct}
            aria-valuemax={mySummary.capacityPct}
          >
            {usedWidth > 0 && (
              <div
                className="bw-bar-used"
                style={{ width: `${usedWidth}%` }}
                title={`Used: ${mySummary.usedPct}%`}
              />
            )}
            {tasksWidth > 0 && (
              <div
                className="bw-bar-expected"
                style={{ width: `${tasksWidth}%` }}
                title={`Remaining Tasks: ${mySummary.expectedTasksPct}%`}
              />
            )}
            {calWidth > 0 && (
              <div
                className="bw-bar-calendar"
                style={{ width: `${calWidth}%` }}
                title={`Calendar Events: ${mySummary.calendarEventsPct}%`}
              />
            )}
          </div>
        </div>

        <div className="bw-stats-row">
          <span className="bw-stat-pill">
            <span className="bw-dot used" />
            <strong>{mySummary.usedPct}%</strong> completed ({mySummary.completedCount})
          </span>
          <span className="bw-stat-pill">
            <span className="bw-dot expected" />
            <strong>{mySummary.expectedTasksPct}%</strong> added ({mySummary.todoCount} open)
          </span>
          {currentUser.bandwidth.includeCalendarEvents && mySummary.calendarEventsPct > 0 && (
            <span className="bw-stat-pill">
              <span className="bw-dot calendar" />
              <strong>{mySummary.calendarEventsPct}%</strong> calendar (
              {mySummary.includedCalendarEventCount})
            </span>
          )}
          <span className="bw-stat-pill" style={{ marginLeft: 'auto', fontWeight: 600 }}>
            {mySummary.overflowPct > 0
              ? `${mySummary.overflowPct}% over cap`
              : `${mySummary.remainingHeadroomPct}% free`}
          </span>
        </div>

        {mySummary.status === 'overloaded' && (
          <div className="bw-banner error">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="warning" size={18} filled />
              <span>
                Over today&apos;s {metric.lower} by <strong>{mySummary.overflowPct}%</strong>. Lighten
                your day?
              </span>
            </div>
            {myTodayTodos[0] && (
              <button
                type="button"
                className="btn btn-sm"
                style={{
                  background: 'var(--md-error)',
                  color: 'var(--md-on-error)',
                  whiteSpace: 'nowrap',
                }}
                onClick={() => pushTaskToTomorrow(myTodayTodos[0].id)}
              >
                <Icon name="event_upcoming" size={15} />
                Push heaviest ({getEffectiveTaskBandwidth(myTodayTodos[0], currentUser.bandwidth)}%)
              </button>
            )}
          </div>
        )}

        {mySummary.status === 'near_limit' && (
          <div className="bw-banner warning">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="info" size={18} />
              <span>
                Close to full capacity ({mySummary.utilizationPct}% planned) — leave breathing room
                for surprises.
              </span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
