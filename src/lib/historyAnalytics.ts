import { addDays, format } from 'date-fns';
import {
  BandwidthSettings,
  CalendarEventItem,
  ComplexityLevel,
  DailyCapacityOverride,
  Task,
  TaskList,
} from '../types/models';
import {
  COMPLEXITY_META,
  getCalendarEventBandwidth,
  getCompletedTaskBandwidth,
  getDailyCapacity,
} from './bandwidth';
import { parseLocalDate, toLocalDateString } from './dateUtils';

export type HistoryRangeDays = 7 | 30 | 90;
export type HistoryBarTone = 'calm' | 'goal' | 'over';

export interface HistoryDayPoint {
  dateStr: string;
  dayLabel: string;
  shortDate: string;
  fullLabel: string;
  tasksPct: number;
  calendarPct: number;
  totalUsedPct: number;
  capacityPct: number;
  completedCount: number;
  calendarCount: number;
  tone: HistoryBarTone;
}

export interface HistoryChartBucket {
  id: string;
  shortLabel: string;
  subLabel: string;
  detailTitle: string;
  tasksPct: number;
  calendarPct: number;
  totalUsedPct: number;
  capacityPct: number;
  completedCount: number;
  calendarCount: number;
  tone: HistoryBarTone;
  isCurrent: boolean;
}

export interface ListBandwidthSlice {
  listId: string;
  name: string;
  color: string;
  icon: string;
  taskCount: number;
  totalPct: number;
  sharePct: number;
}

export interface ComplexityBandwidthSlice {
  level: ComplexityLevel;
  label: string;
  color: string;
  icon: string;
  taskCount: number;
  totalPct: number;
  sharePct: number;
}

export interface HistoryAnalyticsResult {
  rangeDays: HistoryRangeDays;
  startDateStr: string;
  endDateStr: string;
  dailyPoints: HistoryDayPoint[];
  chartBuckets: HistoryChartBucket[];
  kpis: {
    avgDailyTotalPct: number;
    avgTasksPct: number;
    avgCalendarPct: number;
    avgCapacityPct: number;
    goalDaysCount: number;
    overCapacityDaysCount: number;
    completedTasksCount: number;
    totalCompletedTaskPct: number;
  };
  listBreakdown: ListBandwidthSlice[];
  complexityBreakdown: ComplexityBandwidthSlice[];
  completedTasksInRange: Task[];
  allCompletedTasks: Task[];
}

const COMPLEXITY_COLORS: Record<ComplexityLevel, string> = {
  low: '#1e8e3e',
  medium: '#1a73e8',
  high: '#e37400',
  draining: '#d93025',
};

export function resolveCompletedTaskDate(task: Pick<Task, 'scheduledDate' | 'completedAt'>): string | null {
  if (task.scheduledDate) return task.scheduledDate;
  if (task.completedAt && task.completedAt.length >= 10) {
    return task.completedAt.slice(0, 10);
  }
  return null;
}

function classifyBarTone(totalUsedPct: number, capacityPct: number): HistoryBarTone {
  if (capacityPct <= 0) return 'calm';
  if (totalUsedPct > capacityPct) return 'over';
  if (totalUsedPct >= Math.round(capacityPct * 0.9)) return 'goal';
  return 'calm';
}

export function computeHistoryAnalytics(params: {
  rangeDays: HistoryRangeDays;
  todayStr: string;
  uid: string;
  tasks: Task[];
  calendarEvents: CalendarEventItem[];
  lists: TaskList[];
  settings: BandwidthSettings;
  dailyOverrides: DailyCapacityOverride[];
}): HistoryAnalyticsResult {
  const {
    rangeDays,
    todayStr,
    uid,
    tasks,
    calendarEvents,
    lists,
    settings,
    dailyOverrides,
  } = params;

  const todayDate = parseLocalDate(todayStr);
  const dates: string[] = Array.from({ length: rangeDays }, (_, i) =>
    toLocalDateString(addDays(todayDate, i - (rangeDays - 1)))
  );
  const startDateStr = dates[0];
  const endDateStr = dates[dates.length - 1];

  const overridesByDate = new Map<string, DailyCapacityOverride>();
  for (const ov of dailyOverrides) {
    if (ov.uid === uid) {
      overridesByDate.set(ov.date, ov);
    }
  }

  // Personal completed tasks only (strictly private to uid; preserve even if archived)
  const allCompletedTasks = tasks
    .filter(
      (t) =>
        t.status === 'done' &&
        t.assigneeId === uid &&
        t.assignmentStatus !== 'pending' &&
        t.assignmentStatus !== 'declined'
    )
    .sort((a, b) => (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt));

  const tasksByDate = new Map<string, Task[]>();
  const completedTasksInRange: Task[] = [];
  for (const task of allCompletedTasks) {
    const d = resolveCompletedTaskDate(task);
    if (!d) continue;
    if (d >= startDateStr && d <= endDateStr) {
      completedTasksInRange.push(task);
      const bucket = tasksByDate.get(d);
      if (bucket) {
        bucket.push(task);
      } else {
        tasksByDate.set(d, [task]);
      }
    }
  }

  const eventsByDate = new Map<string, CalendarEventItem[]>();
  if (settings.includeCalendarEvents) {
    for (const ev of calendarEvents) {
      if (ev.uid !== uid || ev.excludeFromBandwidth || ev.isAppManagedTask) continue;
      if (ev.date >= startDateStr && ev.date <= endDateStr) {
        const bucket = eventsByDate.get(ev.date);
        if (bucket) {
          bucket.push(ev);
        } else {
          eventsByDate.set(ev.date, [ev]);
        }
      }
    }
  }

  const dailyPoints: HistoryDayPoint[] = dates.map((dateStr) => {
    const dt = parseLocalDate(dateStr);
    const dayTasks = tasksByDate.get(dateStr) || [];
    const dayEvents = eventsByDate.get(dateStr) || [];
    const tasksPct = dayTasks.reduce((sum, t) => sum + getCompletedTaskBandwidth(t, settings), 0);
    const calendarPct = dayEvents.reduce((sum, ev) => sum + getCalendarEventBandwidth(ev, settings), 0);
    const totalUsedPct = tasksPct + calendarPct;
    const capacityPct = getDailyCapacity(dateStr, settings, overridesByDate.get(dateStr));

    return {
      dateStr,
      dayLabel: format(dt, 'EEE'),
      shortDate: format(dt, 'M/d'),
      fullLabel: format(dt, 'EEE, MMM d'),
      tasksPct,
      calendarPct,
      totalUsedPct,
      capacityPct,
      completedCount: dayTasks.length,
      calendarCount: dayEvents.length,
      tone: classifyBarTone(totalUsedPct, capacityPct),
    };
  });

  // Build chart buckets: daily for 7D / 30D, weekly averages for 90D so mobile bars stay readable
  const chartBuckets: HistoryChartBucket[] = [];
  if (rangeDays <= 30) {
    dailyPoints.forEach((pt, idx) => {
      const showTick =
        rangeDays === 7 || idx === 0 || idx === dailyPoints.length - 1 || idx % 5 === 0;
      chartBuckets.push({
        id: pt.dateStr,
        shortLabel: rangeDays === 7 ? pt.dayLabel : showTick ? pt.shortDate : '',
        subLabel: rangeDays === 7 ? pt.shortDate : '',
        detailTitle: pt.fullLabel,
        tasksPct: pt.tasksPct,
        calendarPct: pt.calendarPct,
        totalUsedPct: pt.totalUsedPct,
        capacityPct: pt.capacityPct,
        completedCount: pt.completedCount,
        calendarCount: pt.calendarCount,
        tone: pt.tone,
        isCurrent: pt.dateStr === todayStr,
      });
    });
  } else {
    const chunkSize = 7;
    for (let i = 0; i < dailyPoints.length; i += chunkSize) {
      const slice = dailyPoints.slice(i, i + chunkSize);
      const len = slice.length || 1;
      const avgTasks = Math.round(slice.reduce((s, p) => s + p.tasksPct, 0) / len);
      const avgCal = Math.round(slice.reduce((s, p) => s + p.calendarPct, 0) / len);
      const avgTotal = avgTasks + avgCal;
      const avgCap = Math.round(slice.reduce((s, p) => s + p.capacityPct, 0) / len);
      const totalCompleted = slice.reduce((s, p) => s + p.completedCount, 0);
      const totalCalCount = slice.reduce((s, p) => s + p.calendarCount, 0);
      const first = slice[0];
      const last = slice[slice.length - 1];
      const bucketIdx = Math.floor(i / chunkSize);
      const showTick = bucketIdx === 0 || bucketIdx === 12 || bucketIdx % 3 === 0;

      chartBuckets.push({
        id: `${first.dateStr}_${last.dateStr}`,
        shortLabel: showTick ? first.shortDate : '',
        subLabel: '',
        detailTitle: `${format(parseLocalDate(first.dateStr), 'MMM d')} – ${format(
          parseLocalDate(last.dateStr),
          'MMM d'
        )} (daily avg)`,
        tasksPct: avgTasks,
        calendarPct: avgCal,
        totalUsedPct: avgTotal,
        capacityPct: avgCap,
        completedCount: totalCompleted,
        calendarCount: totalCalCount,
        tone: classifyBarTone(avgTotal, avgCap),
        isCurrent: slice.some((p) => p.dateStr === todayStr),
      });
    }
  }

  const sumTasksPct = dailyPoints.reduce((s, p) => s + p.tasksPct, 0);
  const sumCalPct = dailyPoints.reduce((s, p) => s + p.calendarPct, 0);
  const sumTotalPct = sumTasksPct + sumCalPct;
  const sumCapPct = dailyPoints.reduce((s, p) => s + p.capacityPct, 0);

  const kpis = {
    avgDailyTotalPct: Math.round(sumTotalPct / rangeDays),
    avgTasksPct: Math.round(sumTasksPct / rangeDays),
    avgCalendarPct: Math.round(sumCalPct / rangeDays),
    avgCapacityPct: Math.round(sumCapPct / rangeDays),
    goalDaysCount: dailyPoints.filter((p) => p.tone === 'goal').length,
    overCapacityDaysCount: dailyPoints.filter((p) => p.tone === 'over').length,
    completedTasksCount: completedTasksInRange.length,
    totalCompletedTaskPct: sumTasksPct,
  };

  // Breakdown by List
  const listsById = new Map<string, TaskList>(lists.map((l) => [l.id, l]));
  const listTotals = new Map<string, { taskCount: number; totalPct: number }>();
  for (const task of completedTasksInRange) {
    const pct = getCompletedTaskBandwidth(task, settings);
    const key = task.listId || 'unlisted';
    const curr = listTotals.get(key) || { taskCount: 0, totalPct: 0 };
    curr.taskCount += 1;
    curr.totalPct += pct;
    listTotals.set(key, curr);
  }

  const denomTaskPct = Math.max(1, sumTasksPct);
  const listBreakdown: ListBandwidthSlice[] = Array.from(listTotals.entries())
    .map(([listId, agg]) => {
      const meta = listsById.get(listId);
      return {
        listId,
        name: meta?.name || 'General',
        color: meta?.color || '#1a73e8',
        icon: meta?.icon || 'checklist',
        taskCount: agg.taskCount,
        totalPct: agg.totalPct,
        sharePct: sumTasksPct > 0 ? Math.round((agg.totalPct / denomTaskPct) * 100) : 0,
      };
    })
    .sort((a, b) => b.totalPct - a.totalPct);

  // Breakdown by Complexity
  const levels: ComplexityLevel[] = ['low', 'medium', 'high', 'draining'];
  const complexityMap = new Map<ComplexityLevel, { taskCount: number; totalPct: number }>(
    levels.map((lvl) => [lvl, { taskCount: 0, totalPct: 0 }])
  );
  for (const task of completedTasksInRange) {
    const pct = getCompletedTaskBandwidth(task, settings);
    const lvl: ComplexityLevel = task.complexity || 'medium';
    const entry = complexityMap.get(lvl)!;
    entry.taskCount += 1;
    entry.totalPct += pct;
  }

  const complexityBreakdown: ComplexityBandwidthSlice[] = levels.map((lvl) => {
    const agg = complexityMap.get(lvl)!;
    return {
      level: lvl,
      label: COMPLEXITY_META[lvl].label,
      color: COMPLEXITY_COLORS[lvl],
      icon: COMPLEXITY_META[lvl].icon,
      taskCount: agg.taskCount,
      totalPct: agg.totalPct,
      sharePct: sumTasksPct > 0 ? Math.round((agg.totalPct / denomTaskPct) * 100) : 0,
    };
  });

  return {
    rangeDays,
    startDateStr,
    endDateStr,
    dailyPoints,
    chartBuckets,
    kpis,
    listBreakdown,
    complexityBreakdown,
    completedTasksInRange,
    allCompletedTasks,
  };
}
