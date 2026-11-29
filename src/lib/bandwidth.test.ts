import { describe, it, expect } from 'vitest';
import {
  calculateDefaultBandwidth,
  computeDailyBandwidthSummary,
  DEFAULT_BANDWIDTH_SETTINGS,
  getEffectiveTaskBandwidth,
  getDailyCapacity,
} from './bandwidth';
import { CalendarEventItem, Task } from '../types/models';

const baseTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  householdId: 'h1',
  listId: 'l1',
  isPrivate: false,
  ownerId: 'u1',
  assigneeId: 'u1',
  title: 'Sample Task',
  notes: '',
  tagIds: [],
  subtasks: [],
  status: 'todo',
  scheduledDate: '2026-11-27',
  scheduledTime: null,
  durationMinutes: null,
  complexity: null,
  bandwidthOverridePct: null,
  actualBandwidthPct: null,
  recurrence: null,
  reminders: [],
  googleCalendarEventId: null,
  gmailSource: null,
  completedAt: null,
  createdAt: '2026-11-27T08:00:00Z',
  updatedAt: '2026-11-27T08:00:00Z',
  ...overrides,
});

describe('Bandwidth Engine', () => {
  it('defaults to 10% when neither duration nor complexity is entered', () => {
    expect(calculateDefaultBandwidth(null, null, DEFAULT_BANDWIDTH_SETTINGS)).toBe(10);
    expect(calculateDefaultBandwidth(0, undefined, DEFAULT_BANDWIDTH_SETTINGS)).toBe(10);
  });

  it('calculates duration * complexity against daily active hours', () => {
    // 8h = 480m. 60m = 12.5%. Medium (1.0x) -> 13%
    expect(calculateDefaultBandwidth(60, 'medium', DEFAULT_BANDWIDTH_SETTINGS)).toBe(13);
    // 60m * High (1.5x) = 18.75% -> 19%
    expect(calculateDefaultBandwidth(60, 'high', DEFAULT_BANDWIDTH_SETTINGS)).toBe(19);
    // 120m * Draining (2.0x) = 50%
    expect(calculateDefaultBandwidth(120, 'draining', DEFAULT_BANDWIDTH_SETTINGS)).toBe(50);
    // 60m * Low (0.75x) = 9.375% -> 9%
    expect(calculateDefaultBandwidth(60, 'low', DEFAULT_BANDWIDTH_SETTINGS)).toBe(9);
  });

  it('scales baseline 10% when only complexity is entered', () => {
    expect(calculateDefaultBandwidth(null, 'low', DEFAULT_BANDWIDTH_SETTINGS)).toBe(8);
    expect(calculateDefaultBandwidth(null, 'high', DEFAULT_BANDWIDTH_SETTINGS)).toBe(15);
    expect(calculateDefaultBandwidth(null, 'draining', DEFAULT_BANDWIDTH_SETTINGS)).toBe(20);
  });

  it('honors manual bandwidth override over calculated value', () => {
    const task = baseTask({ durationMinutes: 120, complexity: 'draining', bandwidthOverridePct: 22 });
    expect(getEffectiveTaskBandwidth(task, DEFAULT_BANDWIDTH_SETTINGS)).toBe(22);
  });

  it('resolves weekday capacity and respects low-energy daily override', () => {
    // 2026-11-27 is a Friday (index 5 -> 90% in default settings)
    expect(getDailyCapacity('2026-11-27', DEFAULT_BANDWIDTH_SETTINGS, null)).toBe(90);
    expect(
      getDailyCapacity('2026-11-27', DEFAULT_BANDWIDTH_SETTINGS, {
        id: 'ov1',
        uid: 'u1',
        householdId: 'h1',
        date: '2026-11-27',
        capacityPct: 60,
        label: 'Low-energy day',
      })
    ).toBe(60);
  });

  it('computes used, expected, calendar events, and overload status accurately', () => {
    const tasks: Task[] = [
      baseTask({ id: 't1', status: 'done', bandwidthOverridePct: 30, actualBandwidthPct: 35 }),
      baseTask({ id: 't2', status: 'todo', bandwidthOverridePct: 45 }),
      baseTask({ id: 't3', status: 'todo', assigneeId: 'u2', bandwidthOverridePct: 50 }), // partner task ignored
    ];
    const events: CalendarEventItem[] = [
      {
        id: 'e1',
        uid: 'u1',
        householdId: 'h1',
        date: '2026-11-27',
        startTime: '10:00',
        endTime: '11:00',
        durationMinutes: 60,
        title: 'Dentist',
        complexity: 'high', // 19%
        excludeFromBandwidth: false,
        calendarName: 'Primary',
      },
      {
        id: 'e2',
        uid: 'u1',
        householdId: 'h1',
        date: '2026-11-27',
        startTime: '12:00',
        endTime: '13:00',
        durationMinutes: 60,
        title: 'Lunch break',
        complexity: 'low',
        excludeFromBandwidth: true,
        calendarName: 'Primary',
      },
    ];

    // Friday default capacity = 90%. Used = 35%, Todo = 45%, Calendar = 19% => Total = 99% (Overloaded!)
    const summary = computeDailyBandwidthSummary({
      date: '2026-11-27',
      uid: 'u1',
      tasks,
      calendarEvents: events,
      settings: DEFAULT_BANDWIDTH_SETTINGS,
    });

    expect(summary.capacityPct).toBe(90);
    expect(summary.usedPct).toBe(35);
    expect(summary.expectedTasksPct).toBe(45);
    expect(summary.calendarEventsPct).toBe(19);
    expect(summary.totalExpectedPct).toBe(99);
    expect(summary.overflowPct).toBe(9);
    expect(summary.status).toBe('overloaded');
  });

  it('excludes pending and declined incoming tasks from daily bandwidth until accepted', () => {
    const tasks: Task[] = [
      baseTask({ id: 't1', durationMinutes: 60, complexity: 'medium', assignmentStatus: 'accepted' }), // 13%
      baseTask({ id: 't2', durationMinutes: 120, complexity: 'high', assignmentStatus: 'pending' }), // ignored
      baseTask({ id: 't3', durationMinutes: 60, complexity: 'draining', assignmentStatus: 'declined' }), // ignored
    ];
    const summary = computeDailyBandwidthSummary({
      date: '2026-11-27',
      uid: 'u1',
      tasks,
      calendarEvents: [],
      settings: DEFAULT_BANDWIDTH_SETTINGS,
    });
    expect(summary.expectedTasksPct).toBe(13);
    expect(summary.todoCount).toBe(1);
  });
});
