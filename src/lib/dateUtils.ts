import { addDays, format, parseISO, isValid } from 'date-fns';

export function toLocalDateString(date: Date = new Date()): string {
  return format(date, 'yyyy-MM-dd');
}

export function getTodayString(): string {
  return toLocalDateString(new Date());
}

export function getTomorrowString(baseDateStr?: string): string {
  const base = baseDateStr ? parseLocalDate(baseDateStr) : new Date();
  return toLocalDateString(addDays(base, 1));
}

export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function formatFriendlyDate(dateStr: string | null, todayStr: string = getTodayString()): string {
  if (!dateStr) return 'No date';
  if (dateStr === todayStr) return 'Today';
  if (dateStr === getTomorrowString(todayStr)) return 'Tomorrow';
  const yesterday = toLocalDateString(addDays(parseLocalDate(todayStr), -1));
  if (dateStr === yesterday) return 'Yesterday';
  return format(parseLocalDate(dateStr), 'EEE, MMM d');
}

export function formatTime12h(time24: string | null): string {
  if (!time24) return '';
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return time24;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatDuration(minutes: number | null): string {
  if (!minutes || minutes <= 0) return '';
  if (minutes < 60) return `${minutes}m`;
  const hrs = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function formatDateTimeShort(isoStr: string): string {
  const parsed = parseISO(isoStr);
  if (!isValid(parsed)) return isoStr;
  return format(parsed, 'MMM d, h:mm a');
}

export function formatCreatedDateTime(isoStr?: string | null): string {
  if (!isoStr) return '';
  const parsed = parseISO(isoStr);
  if (!isValid(parsed) || parsed.getTime() <= 0) return '';
  return format(parsed, 'MMM d, yyyy · h:mm a');
}

export function getNextSevenDays(startDateStr: string = getTodayString()): string[] {
  const start = parseLocalDate(startDateStr);
  return Array.from({ length: 7 }, (_, i) => toLocalDateString(addDays(start, i)));
}
