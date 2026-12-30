import { httpsCallable } from 'firebase/functions';
import {
  AvailableCalendarInfo,
  CalendarEventItem,
  ComplexityLevel,
  IcsCalendarFeedInfo,
  Task,
} from '../types/models';
import { getFirebaseFunctions } from './firebase';

const TOKEN_STORAGE_KEY = 'bandwidth_gcal_oauth_token_v1';

export interface GoogleCalendarApiEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  start?: {
    dateTime?: string;
    date?: string;
  };
  end?: {
    dateTime?: string;
    date?: string;
  };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

/**
 * Purges any legacy client-side Google Calendar token left over from older builds.
 * Live Google Calendar OAuth is strictly server-only (stored in `calendarSecrets/{uid}`).
 */
export function clearStoredCalendarToken(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toLocalTimeStr(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function addOneDay(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + 1);
  return toLocalDateStr(dt);
}

export function sanitizeCalendarDocId(uid: string, eventId: string): string {
  return `${uid}_${eventId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

/**
 * Builds a Google Calendar day-view URL for a YYYY-MM-DD local date string.
 * Opens Google Calendar in browser on Web/Desktop and triggers the native
 * Google Calendar app via Android App Links when launched with ACTION_VIEW.
 */
export function getCalendarDayUrl(dateStr?: string | null): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return `https://calendar.google.com/calendar/r/day/${y}/${m}/${d}`;
  }
  return 'https://calendar.google.com/calendar/r';
}

/**
 * Resolves the best URL to open a synced CalendarEventItem in the user's
 * associated calendar app: prefers the exact `htmlLink` from Google Calendar
 * API v3 and falls back to the day view for that event's date.
 */
export function getCalendarEventOpenUrl(
  event: Pick<CalendarEventItem, 'htmlLink' | 'date'>
): string {
  const link = event.htmlLink?.trim();
  if (link && /^https?:\/\//i.test(link)) {
    return link;
  }
  return getCalendarDayUrl(event.date);
}

export function mapGoogleEventsToCalendarItems(params: {
  events: GoogleCalendarApiEvent[];
  uid: string;
  householdId: string;
  defaultComplexity: ComplexityLevel;
  existingEvents: CalendarEventItem[];
}): CalendarEventItem[] {
  const { events, uid, householdId, defaultComplexity, existingEvents } = params;
  const existingById = new Map(existingEvents.map((ev) => [ev.id, ev]));

  const items: CalendarEventItem[] = [];
  for (const ev of events) {
    if (!ev.id || ev.status === 'cancelled') continue;
    if (ev.extendedProperties?.private?.bandwidthTaskId) continue;
    if (!ev.start?.dateTime || !ev.end?.dateTime) continue;

    const start = new Date(ev.start.dateTime);
    const end = new Date(ev.end.dateTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;

    const durationMinutes = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60_000));
    const docId = sanitizeCalendarDocId(uid, ev.id);
    const existing = existingById.get(docId);

    items.push({
      id: docId,
      uid,
      householdId,
      date: toLocalDateStr(start),
      startTime: toLocalTimeStr(start),
      endTime: toLocalTimeStr(end),
      durationMinutes,
      title: ev.summary?.trim() || 'Calendar Event',
      complexity: existing?.complexity || defaultComplexity,
      excludeFromBandwidth: existing?.excludeFromBandwidth ?? false,
      calendarName: 'Google Calendar',
      isAppManagedTask: false,
      googleEventId: ev.id,
      htmlLink: ev.htmlLink ?? existing?.htmlLink ?? null,
    });
  }
  return items;
}

export function buildGoogleEventBodyFromTask(task: Task): Record<string, unknown> {
  const scheduledDate = task.scheduledDate!;
  const base: Record<string, unknown> = {
    summary: task.title,
    description: task.notes || '',
    extendedProperties: {
      private: {
        bandwidthTaskId: task.id,
      },
    },
  };

  if (task.scheduledTime) {
    const [y, m, d] = scheduledDate.split('-').map(Number);
    const [hh, mm] = task.scheduledTime.split(':').map(Number);
    const start = new Date(y, m - 1, d, hh, mm, 0, 0);
    const duration = task.durationMinutes || 30;
    const end = new Date(start.getTime() + duration * 60_000);
    base.start = { dateTime: start.toISOString() };
    base.end = { dateTime: end.toISOString() };
  } else {
    base.start = { date: scheduledDate };
    base.end = { date: addOneDay(scheduledDate) };
  }

  return base;
}

export function extractTaskPatchFromGoogleEvent(
  task: Task,
  ev: GoogleCalendarApiEvent
): Partial<Task> | null {
  if (ev.status === 'cancelled') {
    if (!task.googleCalendarEventId) return null;
    return { googleCalendarEventId: null };
  }

  if (ev.start?.dateTime && ev.end?.dateTime) {
    const start = new Date(ev.start.dateTime);
    const end = new Date(ev.end.dateTime);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;

    const nextDate = toLocalDateStr(start);
    const nextTime = toLocalTimeStr(start);
    const nextDur = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60_000));

    if (
      task.scheduledDate !== nextDate ||
      task.scheduledTime !== nextTime ||
      (task.durationMinutes || 30) !== nextDur ||
      task.googleCalendarEventId !== ev.id
    ) {
      return {
        googleCalendarEventId: ev.id,
        scheduledDate: nextDate,
        scheduledTime: nextTime,
        durationMinutes: nextDur,
      };
    }
    return null;
  }

  if (ev.start?.date) {
    const nextDate = ev.start.date;
    if (
      task.scheduledDate !== nextDate ||
      task.scheduledTime !== null ||
      task.googleCalendarEventId !== ev.id
    ) {
      return {
        googleCalendarEventId: ev.id,
        scheduledDate: nextDate,
        scheduledTime: null,
      };
    }
  }

  return null;
}

export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  } catch {
    return 'America/New_York';
  }
}

export interface ServerCalendarSyncResponse {
  ok: boolean;
  externalCount: number;
  pushedCount: number;
  pulledCount: number;
  lastSyncedAt: string;
  availableCalendars: AvailableCalendarInfo[];
}

export async function startServerGoogleCalendarOAuth(
  timezone?: string,
  bindHash?: string
): Promise<string> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<{ timezone?: string; bindHash?: string }, { authUrl: string }>(
    functions,
    'startGoogleCalendarOAuth'
  );
  const res = await fn({
    timezone: timezone || getBrowserTimeZone(),
    ...(bindHash ? { bindHash } : {}),
  });
  if (!res.data?.authUrl) {
    throw new Error('Server did not return a Google OAuth URL');
  }
  return res.data.authUrl;
}

export async function syncServerGoogleCalendar(
  opts?:
    | string
    | {
        timezone?: string;
        selectedCalendarIds?: string[];
        taskCalendarId?: string;
      }
): Promise<ServerCalendarSyncResponse> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const payload =
    typeof opts === 'string'
      ? { timezone: opts || getBrowserTimeZone() }
      : {
          timezone: opts?.timezone || getBrowserTimeZone(),
          ...(opts?.selectedCalendarIds ? { selectedCalendarIds: opts.selectedCalendarIds } : {}),
          ...(opts?.taskCalendarId ? { taskCalendarId: opts.taskCalendarId } : {}),
        };
  const fn = httpsCallable<
    { timezone?: string; selectedCalendarIds?: string[]; taskCalendarId?: string },
    ServerCalendarSyncResponse
  >(functions, 'syncGoogleCalendar');
  const res = await fn(payload);
  return res.data;
}

export async function disconnectServerGoogleCalendar(): Promise<void> {
  const functions = getFirebaseFunctions();
  if (!functions) return;
  const fn = httpsCallable<Record<string, never>, { ok: boolean }>(
    functions,
    'disconnectGoogleCalendarServer'
  );
  await fn({});
}

export async function pushSingleTaskToServerCalendar(
  taskId: string,
  timezone?: string
): Promise<string> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<
    { taskId: string; timezone?: string },
    { ok: boolean; googleCalendarEventId: string }
  >(functions, 'pushTaskToGoogleCalendar');
  const res = await fn({ taskId, timezone: timezone || getBrowserTimeZone() });
  return res.data.googleCalendarEventId;
}

export interface ServerIcsSyncResponse {
  ok: boolean;
  feedCount: number;
  eventCount: number;
  lastSyncedAt: string;
  feeds: IcsCalendarFeedInfo[];
  feed?: IcsCalendarFeedInfo;
}

export async function addServerIcsCalendarFeed(
  url: string,
  name?: string,
  timezone?: string
): Promise<ServerIcsSyncResponse> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<
    { url: string; name?: string; timezone?: string },
    ServerIcsSyncResponse
  >(functions, 'addIcsCalendarFeed');
  const res = await fn({
    url,
    ...(name?.trim() ? { name: name.trim() } : {}),
    timezone: timezone || getBrowserTimeZone(),
  });
  return res.data;
}

export async function removeServerIcsCalendarFeed(
  feedId: string
): Promise<{ ok: boolean; feeds: IcsCalendarFeedInfo[] }> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<{ feedId: string }, { ok: boolean; feeds: IcsCalendarFeedInfo[] }>(
    functions,
    'removeIcsCalendarFeed'
  );
  const res = await fn({ feedId });
  return res.data;
}

export async function toggleServerIcsCalendarFeed(
  feedId: string,
  enabled: boolean,
  timezone?: string
): Promise<ServerIcsSyncResponse> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<
    { feedId: string; enabled: boolean; timezone?: string },
    ServerIcsSyncResponse
  >(functions, 'toggleIcsCalendarFeed');
  const res = await fn({
    feedId,
    enabled,
    timezone: timezone || getBrowserTimeZone(),
  });
  return res.data;
}

export async function syncServerIcsCalendarFeeds(
  timezone?: string
): Promise<ServerIcsSyncResponse> {
  const functions = getFirebaseFunctions();
  if (!functions) {
    throw new Error('Firebase Functions is not configured');
  }
  const fn = httpsCallable<{ timezone?: string }, ServerIcsSyncResponse>(
    functions,
    'syncIcsCalendarFeeds'
  );
  const res = await fn({ timezone: timezone || getBrowserTimeZone() });
  return res.data;
}
