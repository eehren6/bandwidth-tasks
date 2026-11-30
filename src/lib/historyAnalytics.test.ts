import { describe, expect, it } from 'vitest';
import { computeHistoryAnalytics } from './historyAnalytics';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';
import { CalendarEventItem, Task, TaskList } from '../types/models';

const sampleLists: TaskList[] = [
  {
    id: 'list-home',
    householdId: 'hh-1',
    name: 'Home',
    icon: 'home',
    color: '#1a73e8',
    isPrivate: false,
    ownerId: 'u1',
    defaultSort: 'bandwidth_desc',
    defaultGroup: 'none',
    order: 0,
  },
  {
    id: 'list-work',
    householdId: 'hh-1',
    name: 'Deep Work',
    icon: 'work',
    color: '#6750a4',
    isPrivate: true,
    ownerId: 'u1',
    defaultSort: 'bandwidth_desc',
    defaultGroup: 'none',
    order: 1,
  },
];

function makeCompletedTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    householdId: 'hh-1',
    listId: 'list-home',
    isPrivate: false,
    ownerId: 'u1',
    assigneeId: 'u1',
    assignmentStatus: 'accepted',
    assignedByUid: null,
    declineReason: null,
    notes: '',
    attachments: [],
    tagIds: [],
    subtasks: [],
    status: 'done',
    scheduledDate: '2026-11-30',
    scheduledTime: null,
    durationMinutes: null,
    complexity: 'medium',
    bandwidthOverridePct: 50,
    actualBandwidthPct: null,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: null,
    gmailSource: null,
    completedAt: '2026-11-30T15:00:00.000Z',
    createdAt: '2026-11-30T09:00:00.000Z',
    updatedAt: '2026-11-30T15:00:00.000Z',
    ...overrides,
  };
}

describe('computeHistoryAnalytics', () => {
  it('stacks completed tasks and calendar events, classifies goal/over days, and computes list/complexity splits', () => {
    const tasks: Task[] = [
      makeCompletedTask({
        id: 't1',
        title: 'Write architecture doc',
        listId: 'list-work',
        scheduledDate: '2026-11-30',
        complexity: 'high',
        bandwidthOverridePct: 60,
      }),
      makeCompletedTask({
        id: 't2',
        title: 'Clean kitchen',
        listId: 'list-home',
        scheduledDate: '2026-11-29',
        complexity: 'low',
        bandwidthOverridePct: 110,
      }),
      // Another user's task must never leak into u1's personal Bandwidth history
      makeCompletedTask({
        id: 't3',
        title: 'Partner task',
        assigneeId: 'u2',
        scheduledDate: '2026-11-30',
        bandwidthOverridePct: 80,
      }),
    ];

    const calendarEvents: CalendarEventItem[] = [
      {
        id: 'ev-1',
        uid: 'u1',
        householdId: 'hh-1',
        date: '2026-11-30',
        startTime: '10:00',
        endTime: '11:30',
        durationMinutes: 96, // 96 / 480 = 20% at medium 1.0x
        title: 'Team Sync',
        complexity: 'medium',
        excludeFromBandwidth: false,
        calendarName: 'Google Calendar',
      },
    ];

    const res = computeHistoryAnalytics({
      rangeDays: 7,
      todayStr: '2026-11-30',
      uid: 'u1',
      tasks,
      calendarEvents,
      lists: sampleLists,
      settings: {
        ...DEFAULT_BANDWIDTH_SETTINGS,
        weekdayCapacity: [100, 100, 100, 100, 100, 100, 100],
      },
      dailyOverrides: [],
    });

    expect(res.chartBuckets).toHaveLength(7);
    const todayPoint = res.dailyPoints[6];
    expect(todayPoint.tasksPct).toBe(60);
    expect(todayPoint.calendarPct).toBe(20);
    expect(todayPoint.totalUsedPct).toBe(80);
    expect(todayPoint.tone).toBe('calm');

    const yesterdayPoint = res.dailyPoints[5];
    expect(yesterdayPoint.totalUsedPct).toBe(110);
    expect(yesterdayPoint.tone).toBe('over');

    expect(res.kpis.completedTasksCount).toBe(2);
    expect(res.kpis.overCapacityDaysCount).toBe(1);
    expect(res.listBreakdown[0].listId).toBe('list-home');
    expect(res.listBreakdown[0].totalPct).toBe(110);
    expect(res.listBreakdown[1].listId).toBe('list-work');
    expect(res.listBreakdown[1].totalPct).toBe(60);

    const highSlice = res.complexityBreakdown.find((c) => c.level === 'high')!;
    expect(highSlice.totalPct).toBe(60);
  });

  it('aggregates 90D range into 13 readable weekly buckets', () => {
    const res = computeHistoryAnalytics({
      rangeDays: 90,
      todayStr: '2026-11-30',
      uid: 'u1',
      tasks: [],
      calendarEvents: [],
      lists: sampleLists,
      settings: DEFAULT_BANDWIDTH_SETTINGS,
      dailyOverrides: [],
    });

    expect(res.dailyPoints).toHaveLength(90);
    expect(res.chartBuckets).toHaveLength(13);
  });
});
