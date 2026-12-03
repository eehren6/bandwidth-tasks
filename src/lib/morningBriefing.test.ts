import { describe, it, expect } from 'vitest';
import { Task } from '../types/models';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';
import {
  buildMorningBriefing,
  parseTimeToMinutes,
  shouldShowMorningBriefingToday,
} from './morningBriefing';

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: overrides.id || 't1',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'u1',
    assigneeId: overrides.assigneeId || 'u1',
    title: overrides.title || 'Task',
    notes: '',
    tagIds: [],
    subtasks: [],
    status: overrides.status || 'todo',
    scheduledDate: overrides.scheduledDate ?? '2026-12-03',
    scheduledTime: overrides.scheduledTime ?? null,
    durationMinutes: overrides.durationMinutes ?? 60,
    complexity: overrides.complexity ?? 'medium',
    priority: overrides.priority ?? 'none',
    bandwidthOverridePct: overrides.bandwidthOverridePct ?? null,
    actualBandwidthPct: overrides.actualBandwidthPct ?? null,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: null,
    gmailSource: null,
    completedAt: overrides.completedAt ?? null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  };
}

describe('morningBriefing', () => {
  it('parses HH:mm times with safe 09:00 fallback', () => {
    expect(parseTimeToMinutes('09:00')).toBe(540);
    expect(parseTimeToMinutes('07:30')).toBe(450);
    expect(parseTimeToMinutes('invalid')).toBe(540);
  });

  it('determines whether to show morning briefing based on mode, time, and seen date', () => {
    const nineFifteen = new Date(2026, 11, 3, 9, 15);
    const eightAm = new Date(2026, 11, 3, 8, 0);

    expect(
      shouldShowMorningBriefingToday({ mode: 'in_app_banner', time: '09:00' }, nineFifteen, null)
    ).toBe(true);
    expect(
      shouldShowMorningBriefingToday({ mode: 'in_app_banner', time: '09:00' }, eightAm, null)
    ).toBe(false);
    expect(
      shouldShowMorningBriefingToday(
        { mode: 'in_app_banner', time: '09:00' },
        nineFifteen,
        '2026-12-03'
      )
    ).toBe(false);
    expect(
      shouldShowMorningBriefingToday({ mode: 'email', time: '09:00' }, nineFifteen, null)
    ).toBe(false);
    expect(
      shouldShowMorningBriefingToday({ mode: 'off', time: '09:00' }, nineFifteen, null)
    ).toBe(false);
  });

  it('summarizes yesterday performance, today open tasks, overdue, and upcoming', () => {
    const tasks: Task[] = [
      makeTask({
        id: 'y1',
        status: 'done',
        scheduledDate: '2026-12-02',
        bandwidthOverridePct: 45,
      }),
      makeTask({
        id: 'y2',
        status: 'done',
        scheduledDate: '2026-12-02',
        bandwidthOverridePct: 50,
      }),
      makeTask({
        id: 'over1',
        status: 'todo',
        scheduledDate: '2026-12-01',
        title: 'Overdue bill',
      }),
      makeTask({
        id: 't1',
        status: 'todo',
        scheduledDate: '2026-12-03',
        priority: 'high',
        title: 'Urgent call',
        bandwidthOverridePct: 20,
      }),
      makeTask({
        id: 't2',
        status: 'todo',
        scheduledDate: '2026-12-03',
        priority: 'low',
        title: 'Email reply',
        bandwidthOverridePct: 10,
      }),
      makeTask({
        id: 'u1',
        status: 'todo',
        scheduledDate: '2026-12-05',
        title: 'Dentist appointment',
      }),
    ];

    const briefing = buildMorningBriefing({
      uid: 'u1',
      todayStr: '2026-12-03',
      tasks,
      calendarEvents: [],
      overrides: [],
      bandwidthSettings: DEFAULT_BANDWIDTH_SETTINGS,
    });

    expect(briefing.yesterday.completedCount).toBe(2);
    expect(briefing.yesterday.completedPct).toBe(95);
    expect(briefing.today.openCount).toBe(2);
    expect(briefing.today.openTasks[0].id).toBe('t1'); // high priority first
    expect(briefing.today.overdueCount).toBe(1);
    expect(briefing.upcoming.next3DaysCount).toBe(1);
    expect(briefing.headlineTitle).toContain('2 tasks today');
    expect(briefing.headlineBody).toContain('1 overdue');
    expect(briefing.headlineBody).toContain('Yesterday: 2 done');
  });
});
