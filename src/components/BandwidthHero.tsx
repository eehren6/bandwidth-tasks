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

  const [moreInfoOpen, setMoreInfoOpen] = useState(false);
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
    }
  };

  const toggleMoreInfo = () => {
    setMoreInfoOpen((prev) => {
      const next = !prev;
      if (next) setCustomCapInput(String(mySummary.capacityPct));
      return next;
    });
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

          <span
            className="bw-stat-pill"
            style={{
              fontWeight: 600,
              alignSelf: 'flex-start',
              color:
                mySummary.overflowPct > 0
                  ? 'var(--md-error)'
                  : 'var(--md-on-surface-variant)',
            }}
          >
            {mySummary.overflowPct > 0
              ? `${mySummary.overflowPct}% over cap`
              : `${mySummary.remainingHeadroomPct}% free`}
          </span>
        </div>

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

        {/* Collapsible More Info & Daily Capacity Adjustments */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            type="button"
            className="btn btn-text btn-sm"
            onClick={toggleMoreInfo}
            aria-expanded={moreInfoOpen}
            style={{
              alignSelf: 'flex-start',
              padding: '2px 6px',
              marginLeft: -6,
              fontSize: 12.5,
              color: 'var(--md-on-surface-variant)',
            }}
          >
            <Icon name={moreInfoOpen ? 'expand_less' : 'expand_more'} size={17} />
            {moreInfoOpen ? 'Less info' : 'More info & adjustments'}
          </button>

          {moreInfoOpen && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--md-surface-container-low)',
                border: '1px solid var(--md-outline-variant)',
              }}
            >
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
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                  paddingTop: 8,
                  borderTop: '1px solid var(--md-outline-variant)',
                }}
              >
                <button
                  type="button"
                  className={`chip ${myOverride ? 'selected' : ''}`}
                  onClick={toggleLowEnergy}
                  title="Toggle a 60% low-energy day cap"
                  style={{
                    padding: '4px 10px',
                    fontSize: 12,
                    gap: 5,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Icon name="self_improvement" size={15} />
                  {myOverride ? 'Reset to default' : 'Low-Energy Day (60%)'}
                </button>

                <form
                  onSubmit={applyCustomCapacity}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <label
                    htmlFor="bw-custom-cap-input"
                    style={{ fontSize: 12, fontWeight: 600, color: 'var(--md-on-surface-variant)' }}
                  >
                    Today&apos;s cap %:
                  </label>
                  <input
                    id="bw-custom-cap-input"
                    type="number"
                    min={10}
                    max={200}
                    value={customCapInput}
                    onChange={(e) => setCustomCapInput(e.target.value)}
                    className="m3-input"
                    style={{ width: 76, padding: '5px 8px', fontSize: 12.5 }}
                  />
                  <button type="submit" className="btn btn-filled btn-sm">
                    Apply
                  </button>
                </form>
              </div>
            </div>
          )}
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
