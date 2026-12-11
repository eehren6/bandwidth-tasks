import {
  BandwidthSettings,
  CalendarEventItem,
  ComplexityLevel,
  DailyCapacityOverride,
  Task,
} from '../types/models';
import { parseLocalDate } from './dateUtils';

export const DEFAULT_BANDWIDTH_PCT = 10;

export const DEFAULT_COMPLEXITY_MULTIPLIERS: Record<ComplexityLevel, number> = {
  low: 0.75,
  medium: 1.0,
  high: 1.5,
  draining: 2.0,
};

export const COMPLEXITY_META: Record<
  ComplexityLevel,
  { label: string; shortLabel: string; description: string; icon: string }
> = {
  low: {
    label: 'Low',
    shortLabel: 'Low',
    description: 'Routine or autopilot effort (0.75×)',
    icon: 'spa',
  },
  medium: {
    label: 'Medium',
    shortLabel: 'Med',
    description: 'Standard focused effort (1.0×)',
    icon: 'bolt',
  },
  high: {
    label: 'High',
    shortLabel: 'High',
    description: 'Deep work or mentally demanding (1.5×)',
    icon: 'psychology',
  },
  draining: {
    label: 'Draining',
    shortLabel: 'Draining',
    description: 'High friction or heavy energy cost (2.0×)',
    icon: 'local_fire_department',
  },
};

export const DEFAULT_BANDWIDTH_SETTINGS: BandwidthSettings = {
  metricName: 'Bandwidth',
  dailyActiveHours: 8,
  // Sun, Mon, Tue, Wed, Thu, Fri, Sat
  weekdayCapacity: [70, 100, 100, 100, 100, 90, 70],
  includeCalendarEvents: true,
  defaultCalendarComplexity: 'medium',
  warningThresholdPct: 85,
  complexityMultipliers: { ...DEFAULT_COMPLEXITY_MULTIPLIERS },
};

/**
 * Calculates default Bandwidth percentage from estimated duration & complexity.
 * - Neither entered -> 10%
 * - Duration + Complexity -> (duration / (dailyActiveHours * 60)) * 100 * multiplier
 * - Duration only -> assumes medium (1.0x) multiplier
 * - Complexity only -> 10% * multiplier
 */
export function calculateDefaultBandwidth(
  durationMinutes: number | null | undefined,
  complexity: ComplexityLevel | null | undefined,
  settings: BandwidthSettings = DEFAULT_BANDWIDTH_SETTINGS
): number {
  const hasDuration = typeof durationMinutes === 'number' && durationMinutes > 0;
  const hasComplexity = complexity !== null && complexity !== undefined;

  if (!hasDuration && !hasComplexity) {
    return DEFAULT_BANDWIDTH_PCT;
  }

  const multipliers = settings.complexityMultipliers ?? DEFAULT_COMPLEXITY_MULTIPLIERS;
  const multiplier = hasComplexity ? multipliers[complexity] : multipliers.medium;
  const activeMinutes = Math.max(60, (settings.dailyActiveHours || 8) * 60);

  if (hasDuration) {
    const raw = (durationMinutes / activeMinutes) * 100 * multiplier;
    return Math.max(1, Math.round(raw));
  }

  // Complexity only: scale the default 10% baseline
  return Math.max(1, Math.round(DEFAULT_BANDWIDTH_PCT * multiplier));
}

/**
 * Returns true when a task is active/actionable (excludes archived tasks and incoming pending or declined assignments).
 */
export function isActionableTask(task: Pick<Task, 'assignmentStatus' | 'archived'>): boolean {
  return !task.archived && task.assignmentStatus !== 'pending' && task.assignmentStatus !== 'declined';
}

/**
 * Returns the effective planned Bandwidth % for a task (override takes precedence).
 */
export function getEffectiveTaskBandwidth(
  task: Pick<Task, 'durationMinutes' | 'complexity' | 'bandwidthOverridePct'>,
  settings: BandwidthSettings = DEFAULT_BANDWIDTH_SETTINGS
): number {
  if (typeof task.bandwidthOverridePct === 'number' && task.bandwidthOverridePct >= 0) {
    return Math.round(task.bandwidthOverridePct);
  }
  return calculateDefaultBandwidth(task.durationMinutes, task.complexity, settings);
}

/**
 * Returns the used Bandwidth % for a completed task (actual adjusted value if set).
 */
export function getCompletedTaskBandwidth(
  task: Pick<Task, 'durationMinutes' | 'complexity' | 'bandwidthOverridePct' | 'actualBandwidthPct'>,
  settings: BandwidthSettings = DEFAULT_BANDWIDTH_SETTINGS
): number {
  if (typeof task.actualBandwidthPct === 'number' && task.actualBandwidthPct >= 0) {
    return Math.round(task.actualBandwidthPct);
  }
  return getEffectiveTaskBandwidth(task, settings);
}

/**
 * Calculates Bandwidth % contributed by an external Google Calendar event.
 */
export function getCalendarEventBandwidth(
  event: CalendarEventItem,
  settings: BandwidthSettings = DEFAULT_BANDWIDTH_SETTINGS
): number {
  if (event.excludeFromBandwidth || event.isAppManagedTask) {
    return 0;
  }
  return calculateDefaultBandwidth(
    event.durationMinutes,
    event.complexity ?? settings.defaultCalendarComplexity,
    settings
  );
}

/**
 * Resolves a user's daily capacity % for a given YYYY-MM-DD date.
 */
export function getDailyCapacity(
  dateStr: string,
  settings: BandwidthSettings = DEFAULT_BANDWIDTH_SETTINGS,
  override?: DailyCapacityOverride | null
): number {
  if (override && override.capacityPct > 0) {
    return Math.round(override.capacityPct);
  }
  const dayOfWeek = parseLocalDate(dateStr).getDay();
  return settings.weekdayCapacity[dayOfWeek] ?? 100;
}

export type BandwidthLoadStatus = 'calm' | 'near_limit' | 'overloaded';

export interface DailyBandwidthSummary {
  date: string;
  capacityPct: number;
  usedPct: number;
  expectedTasksPct: number;
  calendarEventsPct: number;
  /** Remaining expected bandwidth = active tasks + included calendar events */
  expectedRemainingPct: number;
  /** Total expected for the day = used + expectedRemaining */
  totalExpectedPct: number;
  remainingHeadroomPct: number;
  overflowPct: number;
  utilizationPct: number;
  status: BandwidthLoadStatus;
  completedCount: number;
  todoCount: number;
  includedCalendarEventCount: number;
}

export function computeDailyBandwidthSummary(params: {
  date: string;
  uid: string;
  tasks: Task[];
  calendarEvents: CalendarEventItem[];
  settings: BandwidthSettings;
  override?: DailyCapacityOverride | null;
}): DailyBandwidthSummary {
  const { date, uid, tasks, calendarEvents, settings, override } = params;
  const capacityPct = getDailyCapacity(date, settings, override);

  let usedPct = 0;
  let expectedTasksPct = 0;
  let completedCount = 0;
  let todoCount = 0;

  for (const task of tasks) {
    if (task.isSomeday) continue;
    if (task.assigneeId !== uid || task.scheduledDate !== date) continue;
    // Pending incoming or declined assignments don't consume your daily bandwidth until accepted
    if (task.assignmentStatus === 'pending' || task.assignmentStatus === 'declined') continue;
    if (task.status === 'done') {
      usedPct += getCompletedTaskBandwidth(task, settings);
      completedCount += 1;
    } else {
      expectedTasksPct += getEffectiveTaskBandwidth(task, settings);
      todoCount += 1;
    }
  }

  let calendarEventsPct = 0;
  let includedCalendarEventCount = 0;
  if (settings.includeCalendarEvents) {
    for (const ev of calendarEvents) {
      if (ev.uid !== uid || ev.date !== date || ev.excludeFromBandwidth || ev.isAppManagedTask) {
        continue;
      }
      calendarEventsPct += getCalendarEventBandwidth(ev, settings);
      includedCalendarEventCount += 1;
    }
  }

  const expectedRemainingPct = expectedTasksPct + calendarEventsPct;
  const totalExpectedPct = usedPct + expectedRemainingPct;
  const remainingHeadroomPct = Math.max(0, capacityPct - totalExpectedPct);
  const overflowPct = Math.max(0, totalExpectedPct - capacityPct);
  const utilizationPct = capacityPct > 0 ? Math.round((totalExpectedPct / capacityPct) * 100) : 0;

  let status: BandwidthLoadStatus = 'calm';
  if (totalExpectedPct > capacityPct) {
    status = 'overloaded';
  } else if (utilizationPct >= (settings.warningThresholdPct || 85)) {
    status = 'near_limit';
  }

  return {
    date,
    capacityPct,
    usedPct,
    expectedTasksPct,
    calendarEventsPct,
    expectedRemainingPct,
    totalExpectedPct,
    remainingHeadroomPct,
    overflowPct,
    utilizationPct,
    status,
    completedCount,
    todoCount,
    includedCalendarEventCount,
  };
}
