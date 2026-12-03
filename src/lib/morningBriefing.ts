import { addDays, subDays } from 'date-fns';
import {
  BandwidthSettings,
  CalendarEventItem,
  DailyCapacityOverride,
  MorningBriefingSettings,
  Task,
} from '../types/models';
import { computeDailyBandwidthSummary, isActionableTask } from './bandwidth';
import { parseLocalDate, toLocalDateString } from './dateUtils';
import { sortTasks } from './taskSorting';
import { getMetricTerminology } from '../config/terminology';

export interface MorningBriefingData {
  todayStr: string;
  yesterdayStr: string;
  yesterday: {
    completedCount: number;
    openRemainingCount: number;
    completedPct: number;
    capacityPct: number;
    completionRatioPct: number;
    summaryLine: string;
  };
  today: {
    openTasks: Task[];
    openCount: number;
    overdueCount: number;
    plannedPct: number;
    capacityPct: number;
    calendarEventCount: number;
  };
  upcoming: {
    next3DaysCount: number;
    topTasks: Task[];
  };
  headlineTitle: string;
  headlineBody: string;
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function parseTimeToMinutes(hhmm: string | undefined | null): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return 9 * 60; // default 09:00
  const hours = Math.min(23, Math.max(0, Number(match[1])));
  const mins = Math.min(59, Math.max(0, Number(match[2])));
  return hours * 60 + mins;
}

export function shouldShowMorningBriefingToday(
  settings: MorningBriefingSettings | undefined,
  now: Date,
  lastSeenDate: string | null
): boolean {
  const mode = settings?.mode ?? 'in_app_banner';
  if (mode !== 'in_app_banner' && mode !== 'both') return false;
  const todayStr = toLocalDateString(now);
  if (lastSeenDate === todayStr) return false;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const targetMinutes = parseTimeToMinutes(settings?.time);
  return nowMinutes >= targetMinutes;
}

export function buildMorningBriefing(params: {
  uid: string;
  todayStr: string;
  tasks: Task[];
  calendarEvents: CalendarEventItem[];
  overrides: DailyCapacityOverride[];
  bandwidthSettings: BandwidthSettings;
}): MorningBriefingData {
  const { uid, todayStr, tasks, calendarEvents, overrides, bandwidthSettings } = params;
  const metric = getMetricTerminology(bandwidthSettings.metricName);

  const todayDate = parseLocalDate(todayStr);
  const yesterdayStr = toLocalDateString(subDays(todayDate, 1));
  const tomorrowStr = toLocalDateString(addDays(todayDate, 1));
  const plus3Str = toLocalDateString(addDays(todayDate, 3));

  const myTasks = tasks.filter((t) => t.assigneeId === uid && isActionableTask(t));

  // Yesterday's performance
  const yOverride = overrides.find((o) => o.uid === uid && o.date === yesterdayStr) || null;
  const ySummary = computeDailyBandwidthSummary({
    date: yesterdayStr,
    uid,
    tasks,
    calendarEvents,
    settings: bandwidthSettings,
    override: yOverride,
  });
  const yCapacity = ySummary.capacityPct;
  const yDoneCount = myTasks.filter(
    (t) => t.status === 'done' && t.scheduledDate === yesterdayStr
  ).length;
  const yOpenRemaining = myTasks.filter(
    (t) => t.status === 'todo' && t.scheduledDate === yesterdayStr
  ).length;
  const completionRatioPct =
    yCapacity > 0 ? Math.round((ySummary.usedPct / yCapacity) * 100) : 0;

  let summaryLine = 'Fresh start today — pace yourself and focus on what matters most.';
  if (yDoneCount > 0 && completionRatioPct >= 90) {
    summaryLine = `Strong finish yesterday — you completed ${yDoneCount} ${
      yDoneCount === 1 ? 'task' : 'tasks'
    } (${ySummary.usedPct}% of your ${yCapacity}% ${metric.singular})!`;
  } else if (yDoneCount > 0) {
    summaryLine = `You wrapped up ${yDoneCount} ${
      yDoneCount === 1 ? 'task' : 'tasks'
    } yesterday (${ySummary.usedPct}% / ${yCapacity}% ${metric.singular}).`;
  } else if (yOpenRemaining > 0) {
    summaryLine = `${yOpenRemaining} ${
      yOpenRemaining === 1 ? 'task' : 'tasks'
    } carried over from yesterday — consider trimming or rescheduling.`;
  }

  // Today's open & overdue tasks
  const todayOpenRaw = myTasks.filter(
    (t) => t.status === 'todo' && t.scheduledDate === todayStr
  );
  const todayOpen = sortTasks(todayOpenRaw, 'priority_desc', bandwidthSettings);
  const overdueCount = myTasks.filter(
    (t) => t.status === 'todo' && t.scheduledDate !== null && t.scheduledDate < todayStr
  ).length;

  const todayOverride = overrides.find((o) => o.uid === uid && o.date === todayStr) || null;
  const todaySummary = computeDailyBandwidthSummary({
    date: todayStr,
    uid,
    tasks,
    calendarEvents,
    settings: bandwidthSettings,
    override: todayOverride,
  });
  const todayCalendarEvents = calendarEvents.filter(
    (ev) => ev.uid === uid && ev.date === todayStr && !ev.isAppManagedTask
  );

  // Upcoming next 3 days
  const upcomingRaw = myTasks.filter(
    (t) =>
      t.status === 'todo' &&
      t.scheduledDate !== null &&
      t.scheduledDate >= tomorrowStr &&
      t.scheduledDate <= plus3Str
  );
  const upcomingSorted = sortTasks(upcomingRaw, 'due_asc', bandwidthSettings);

  const headlineTitle =
    todayOpen.length === 0
      ? 'Good morning! Clear slate today'
      : `Good morning! ${todayOpen.length} ${todayOpen.length === 1 ? 'task' : 'tasks'} today`;

  const headlineParts: string[] = [
    `${todaySummary.totalExpectedPct}% / ${todaySummary.capacityPct}% ${metric.singular}`,
  ];
  if (overdueCount > 0) {
    headlineParts.push(`${overdueCount} overdue`);
  }
  if (yDoneCount > 0) {
    headlineParts.push(`Yesterday: ${yDoneCount} done (${ySummary.usedPct}%)`);
  }
  const headlineBody = headlineParts.join(' · ');

  return {
    todayStr,
    yesterdayStr,
    yesterday: {
      completedCount: yDoneCount,
      openRemainingCount: yOpenRemaining,
      completedPct: ySummary.usedPct,
      capacityPct: yCapacity,
      completionRatioPct,
      summaryLine,
    },
    today: {
      openTasks: todayOpen,
      openCount: todayOpen.length,
      overdueCount,
      plannedPct: todaySummary.totalExpectedPct,
      capacityPct: todaySummary.capacityPct,
      calendarEventCount: todayCalendarEvents.length,
    },
    upcoming: {
      next3DaysCount: upcomingSorted.length,
      topTasks: upcomingSorted.slice(0, 5),
    },
    headlineTitle,
    headlineBody,
  };
}
