import { addDays, addWeeks } from 'date-fns';
import { RecurrenceRule } from '../types/models';
import { parseLocalDate, toLocalDateString } from './dateUtils';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function addMonthsWithAnchor(baseDate: Date, months: number, anchorDay?: number): Date {
  const targetDay = Math.max(1, Math.min(31, anchorDay ?? baseDate.getDate()));
  const rawMonth = baseDate.getMonth() + months;
  const targetYear = baseDate.getFullYear() + Math.floor(rawMonth / 12);
  const targetMonth = ((rawMonth % 12) + 12) % 12;
  const lastDayOfMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(targetDay, lastDayOfMonth));
}

function addYearsWithAnchor(baseDate: Date, years: number, anchorDay?: number): Date {
  const targetDay = Math.max(1, Math.min(31, anchorDay ?? baseDate.getDate()));
  const targetYear = baseDate.getFullYear() + years;
  const targetMonth = baseDate.getMonth();
  const lastDayOfMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(targetDay, lastDayOfMonth));
}

function addInterval(
  baseDate: Date,
  interval: number,
  unit: RecurrenceRule['unit'],
  anchorDay?: number
): Date {
  const safeInterval = Math.max(1, Math.floor(interval || 1));
  switch (unit) {
    case 'days':
      return addDays(baseDate, safeInterval);
    case 'weeks':
      return addWeeks(baseDate, safeInterval);
    case 'months':
      return addMonthsWithAnchor(baseDate, safeInterval, anchorDay);
    case 'years':
      return addYearsWithAnchor(baseDate, safeInterval, anchorDay);
  }
}

/**
 * Computes the next YYYY-MM-DD occurrence date for a recurring task.
 * - mode === 'after_completion': advances from completedDate by interval + unit.
 * - mode === 'fixed': advances strictly from scheduledDate (or completedDate if unscheduled).
 *   If unit === 'weeks' and weekdays are selected, finds the next selected weekday
 *   in the current week, or jumps by `interval` weeks to the first selected weekday.
 */
export function getNextOccurrenceDate(
  currentScheduledDate: string | null,
  completedDate: string,
  rule: RecurrenceRule
): string | null {
  const safeInterval = Math.max(1, Math.floor(rule.interval || 1));
  let nextDate: Date;

  if (rule.mode === 'after_completion') {
    // Never apply a fixed-schedule anchorDay to after_completion rules; always anchor on completedDate
    nextDate = addInterval(parseLocalDate(completedDate), safeInterval, rule.unit);
  } else {
    const anchor = parseLocalDate(currentScheduledDate || completedDate);

    if (rule.unit === 'weeks' && rule.weekdays && rule.weekdays.length > 0) {
      const sortedDays = [...new Set(rule.weekdays)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
      const currentDow = anchor.getDay();
      const laterInSameWeek = sortedDays.find((d) => d > currentDow);

      if (laterInSameWeek !== undefined) {
        nextDate = addDays(anchor, laterInSameWeek - currentDow);
      } else {
        // Jump to the start of the current week (Sunday), add `interval` weeks, then pick first weekday
        const startOfWeek = addDays(anchor, -currentDow);
        const targetWeekStart = addWeeks(startOfWeek, safeInterval);
        nextDate = addDays(targetWeekStart, sortedDays[0]);
      }
    } else {
      nextDate = addInterval(anchor, safeInterval, rule.unit, rule.anchorDay);
    }
  }

  const nextStr = toLocalDateString(nextDate);
  if (rule.endDate && nextStr > rule.endDate) {
    return null;
  }
  return nextStr;
}

export function formatRecurrenceSummary(rule: RecurrenceRule | null): string {
  if (!rule) return 'Does not repeat';
  const interval = Math.max(1, Math.floor(rule.interval || 1));

  if (rule.mode === 'after_completion') {
    const unitLabel = interval === 1 ? rule.unit.slice(0, -1) : rule.unit;
    return `${interval} ${unitLabel} after completion`;
  }

  if (rule.unit === 'weeks' && rule.weekdays && rule.weekdays.length > 0) {
    const sorted = [...new Set(rule.weekdays)].sort((a, b) => a - b);
    const daysText = sorted.map((d) => WEEKDAY_SHORT[d]).join(', ');
    if (interval === 1) {
      if (sorted.length === 5 && sorted[0] === 1 && sorted[4] === 5) return 'Every weekday';
      if (sorted.length === 7) return 'Every day';
      return `Weekly on ${daysText}`;
    }
    return `Every ${interval} weeks on ${daysText}`;
  }

  if (interval === 1) {
    switch (rule.unit) {
      case 'days':
        return 'Every day';
      case 'weeks':
        return 'Every week';
      case 'months':
        return 'Every month';
      case 'years':
        return 'Every year';
    }
  }

  return `Every ${interval} ${rule.unit}`;
}
