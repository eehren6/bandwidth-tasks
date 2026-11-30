import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../data/store';
import { computeDailyBandwidthSummary, getEffectiveTaskBandwidth, isActionableTask } from '../lib/bandwidth';
import { getMetricTerminology } from '../config/terminology';
import { getTodayString } from '../lib/dateUtils';
import { parseNaturalTaskInput } from '../lib/naturalLanguage';
import { Icon } from './Icon';

declare global {
  interface Window {
    bandwidthDesktop?: {
      setOpacity: (opacity: number) => void;
      setAlwaysOnTop: (flag: boolean) => void;
      openMainApp: () => void;
      minimizeWidget: () => void;
    };
  }
}

/**
 * Ultra-clean compact Widget View (?widget=1) designed for the Windows Floating
 * Desktop Widget (Electron) with live transparency slider, pin-on-top, Today's
 * Bandwidth meter, interactive task checkoffs, and instant Task/Note Quick-Add.
 */
export const WidgetModeView: React.FC = () => {
  const {
    currentUser,
    allMembers,
    tags,
    visibleTasks,
    calendarEvents,
    dailyOverrides,
    toggleTaskComplete,
    createTask,
    createNote,
  } = useAppStore();

  const [opacity, setOpacity] = useState<number>(() => {
    const saved = Number(localStorage.getItem('bandwidth_widget_opacity'));
    return !Number.isNaN(saved) && saved >= 0.25 && saved <= 1 ? saved : 0.92;
  });
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(true);
  const [showControls, setShowControls] = useState<boolean>(false);
  const [captureMode, setCaptureMode] = useState<'task' | 'note'>('task');
  const [quickInput, setQuickInput] = useState('');
  const [today, setToday] = useState<string>(() => getTodayString());

  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getTodayString();
      setToday((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const metric = getMetricTerminology(currentUser.bandwidth.metricName);

  useEffect(() => {
    localStorage.setItem('bandwidth_widget_opacity', String(opacity));
    window.bandwidthDesktop?.setOpacity(opacity);
  }, [opacity]);

  useEffect(() => {
    window.bandwidthDesktop?.setAlwaysOnTop(alwaysOnTop);
  }, [alwaysOnTop]);

  const myOverride = dailyOverrides.find((o) => o.uid === currentUser.uid && o.date === today);
  const summary = computeDailyBandwidthSummary({
    date: today,
    uid: currentUser.uid,
    tasks: visibleTasks,
    calendarEvents,
    settings: currentUser.bandwidth,
    override: myOverride,
  });

  const todayTasks = useMemo(
    () =>
      visibleTasks
        .filter(
          (t) =>
            t.assigneeId === currentUser.uid &&
            isActionableTask(t) &&
            t.scheduledDate === today
        )
        .sort((a, b) => {
          if (a.status !== b.status) return a.status === 'todo' ? -1 : 1;
          return (
            getEffectiveTaskBandwidth(b, currentUser.bandwidth) -
            getEffectiveTaskBandwidth(a, currentUser.bandwidth)
          );
        }),
    [visibleTasks, currentUser, today]
  );

  const scaleMax = Math.max(summary.capacityPct, summary.totalExpectedPct, 100);
  const usedWidth = Math.min(100, (summary.usedPct / scaleMax) * 100);
  const tasksWidth = Math.min(100 - usedWidth, (summary.expectedTasksPct / scaleMax) * 100);

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickInput.trim()) return;
    if (captureMode === 'note') {
      createNote({ title: quickInput.trim() });
    } else {
      const parsed = parseNaturalTaskInput(quickInput, {
        todayStr: today,
        members: allMembers,
        tags,
      });
      createTask({
        title: parsed.cleanTitle || quickInput.trim(),
        scheduledDate: parsed.scheduledDate ?? today,
        scheduledTime: parsed.scheduledTime,
        durationMinutes: parsed.durationMinutes,
        complexity: parsed.complexity,
        bandwidthOverridePct: parsed.bandwidthOverridePct,
        assigneeId: parsed.assigneeId ?? currentUser.uid,
        tagIds: parsed.tagIds,
      });
    }
    setQuickInput('');
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        padding: 12,
        background: 'transparent',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div
        className="m3-card elevated"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          borderRadius: 22,
          padding: 14,
          background: 'var(--md-surface-container-lowest)',
          opacity: window.bandwidthDesktop ? 1 : opacity,
          boxShadow: '0 8px 28px rgba(0,0,0,0.22)',
        }}
      >
        {/* Draggable Widget Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            // Allows dragging the frameless Electron window
            WebkitAppRegion: 'drag',
          } as React.CSSProperties}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span
              style={{
                width: 26,
                height: 26,
                borderRadius: 8,
                background: 'var(--md-primary)',
                color: 'var(--md-on-primary)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Icon name="speed" size={16} filled />
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13.5, lineHeight: 1.1 }}>
                Today · {summary.totalExpectedPct}% / {summary.capacityPct}%
              </div>
              <div style={{ fontSize: 11, color: 'var(--md-on-surface-variant)' }}>
                {summary.usedPct}% done · {summary.expectedTasksPct}% open
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              WebkitAppRegion: 'no-drag',
            } as React.CSSProperties}
          >
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setAlwaysOnTop((v) => !v)}
              aria-label={alwaysOnTop ? 'Unpin from top' : 'Pin always on top'}
              title={alwaysOnTop ? 'Unpin from top' : 'Pin always on top'}
            >
              <Icon
                name="push_pin"
                size={16}
                filled={alwaysOnTop}
                style={{ color: alwaysOnTop ? 'var(--md-primary)' : undefined }}
              />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => setShowControls((v) => !v)}
              aria-label="Transparency and Widget Options"
              title="Transparency & Widget Options"
            >
              <Icon name="opacity" size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 28, height: 28 }}
              onClick={() => {
                if (window.bandwidthDesktop) {
                  window.bandwidthDesktop.openMainApp();
                } else {
                  window.location.href = '/';
                }
              }}
              aria-label="Open full Bandwidth app"
              title="Open full Bandwidth app"
            >
              <Icon name="open_in_new" size={16} />
            </button>
          </div>
        </div>

        {/* Transparency Slider Panel */}
        {showControls && (
          <div
            style={{
              padding: '8px 10px',
              borderRadius: 12,
              background: 'var(--md-surface-container)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 12,
            }}
          >
            <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
              Opacity {Math.round(opacity * 100)}%
            </span>
            <input
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              style={{ flex: 1, accentColor: 'var(--md-primary)' }}
            />
          </div>
        )}

        {/* Compact Dual-Segment Bandwidth Bar */}
        <div className="bw-bar-track" style={{ height: 10 }}>
          {usedWidth > 0 && <div className="bw-bar-used" style={{ width: `${usedWidth}%` }} />}
          {tasksWidth > 0 && <div className="bw-bar-expected" style={{ width: `${tasksWidth}%` }} />}
        </div>

        {/* Instant Quick-Add Task / Note */}
        <form onSubmit={handleQuickAdd} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            type="button"
            className="chip"
            style={{ padding: '4px 8px', fontSize: 11.5 }}
            onClick={() => setCaptureMode((m) => (m === 'task' ? 'note' : 'task'))}
            title="Switch between Quick Task and Quick Note"
          >
            <Icon name={captureMode === 'task' ? 'add_task' : 'sticky_note_2'} size={14} />
            {captureMode === 'task' ? 'Task' : 'Note'}
          </button>
          <input
            type="text"
            className="m3-input"
            style={{ flex: 1, minWidth: 0, padding: '6px 10px', fontSize: 12.5 }}
            placeholder={
              captureMode === 'task'
                ? 'Quick task (e.g. Call vet 30m med)…'
                : 'Quick note…'
            }
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
          />
          <button type="submit" className="btn btn-filled btn-sm" style={{ padding: '6px 10px' }}>
            <Icon name="add" size={16} />
          </button>
        </form>

        {/* Compact Today's Tasks List */}
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {todayTasks.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '20px 8px',
                fontSize: 12.5,
                color: 'var(--md-on-surface-variant)',
              }}
            >
              All clear for today! ({summary.remainingHeadroomPct}% {metric.lower} free)
            </div>
          ) : (
            todayTasks.map((t) => {
              const done = t.status === 'done';
              const pct = getEffectiveTaskBandwidth(t, currentUser.bandwidth);
              return (
                <div
                  key={t.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '7px 10px',
                    borderRadius: 12,
                    background: done ? 'var(--md-surface-container-low)' : 'var(--md-surface-container)',
                    opacity: done ? 0.65 : 1,
                  }}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={done}
                    className={`task-check-btn ${done ? 'checked' : ''}`}
                    style={{ width: 18, height: 18, marginTop: 0 }}
                    onClick={() => toggleTaskComplete(t.id)}
                    aria-label={done ? `Uncheck ${t.title}` : `Complete ${t.title}`}
                  >
                    {done && <Icon name="check" size={13} />}
                  </button>
                  <span
                    style={{
                      flex: 1,
                      fontSize: 13,
                      fontWeight: 500,
                      textDecoration: done ? 'line-through' : 'none',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.title}
                  </span>
                  <span
                    className={`bw-pill ${done ? 'used' : ''}`}
                    style={{ fontSize: 11, padding: '2px 7px' }}
                  >
                    {pct}%
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
