import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  AvailableCalendarInfo,
  CalendarEventItem,
  ComplexityLevel,
  IcsCalendarFeedInfo,
  Task,
} from '../types/models';
import { getFirebaseAuth, getFirebaseFunctions } from './firebase';
import { isNativeAndroid } from './androidBridge';
import { isActionableTask } from './bandwidth';

export const GOOGLE_CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];

const TOKEN_STORAGE_KEY = 'bandwidth_gcal_oauth_token_v1';
const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';

interface StoredCalendarToken {
  accessToken: string;
  expiresAt: number;
  uid: string;
}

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

function getTokenStorage(): Storage | null {
  if (typeof localStorage !== 'undefined') return localStorage;
  if (typeof sessionStorage !== 'undefined') return sessionStorage;
  return null;
}

export function getStoredCalendarToken(uid: string): string | null {
  if (!uid) return null;
  const storage = getTokenStorage();
  if (!storage) return null;
  try {
    const raw =
      storage.getItem(TOKEN_STORAGE_KEY) ??
      (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TOKEN_STORAGE_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredCalendarToken;
    if (
      parsed.uid !== uid ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      Date.now() >= parsed.expiresAt - 60_000
    ) {
      return null;
    }
    return parsed.accessToken;
  } catch {
    return null;
  }
}

export function saveStoredCalendarToken(uid: string, accessToken: string, expiresInSec = 3300): void {
  if (!uid || !accessToken) return;
  const storage = getTokenStorage();
  if (!storage) return;
  try {
    const payload: StoredCalendarToken = {
      uid,
      accessToken,
      expiresAt: Date.now() + expiresInSec * 1000,
    };
    storage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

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

export async function requestGoogleCalendarAccessToken(uid: string): Promise<string> {
  if (isNativeAndroid()) {
    const result = await FirebaseAuthentication.signInWithGoogle({
      scopes: GOOGLE_CALENDAR_SCOPES,
    });
    const token = result.credential?.accessToken;
    if (!token) {
      throw new Error('Google Calendar permission did not return an access token');
    }
    saveStoredCalendarToken(uid, token);
    return token;
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase Auth is not configured');
  }

  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_CALENDAR_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent',
    include_granted_scopes: 'true',
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken;
  if (!token) {
    throw new Error('Google Calendar permission did not return an access token');
  }
  saveStoredCalendarToken(uid, token);
  return token;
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

async function calendarFetch<T>(
  accessToken: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${CALENDAR_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (res.status === 401) {
    clearStoredCalendarToken();
    throw new Error('CALENDAR_TOKEN_EXPIRED');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Calendar API error (${res.status}): ${errText.slice(0, 160)}`);
  }

  if (res.status === 204) {
    return {} as T;
  }

  return (await res.json()) as T;
}

export interface CalendarSyncResult {
  externalEvents: CalendarEventItem[];
  taskPatches: Array<{ taskId: string; patch: Partial<Task> }>;
  pushedCount: number;
  pulledCount: number;
  syncStartDate: string;
  syncEndDate: string;
}

export async function runTwoWayGoogleCalendarSync(params: {
  accessToken: string;
  uid: string;
  householdId: string;
  defaultComplexity: ComplexityLevel;
  tasks: Task[];
  existingCalendarEvents: CalendarEventItem[];
}): Promise<CalendarSyncResult> {
  const {
    accessToken,
    uid,
    householdId,
    defaultComplexity,
    tasks,
    existingCalendarEvents,
  } = params;

  const todayMidnight = new Date();
  todayMidnight.setHours(0, 0, 0, 0);
  const startWindow = new Date(todayMidnight.getTime() - 30 * 24 * 60 * 60 * 1000);
  const endWindow = new Date(todayMidnight.getTime() + 14 * 24 * 60 * 60 * 1000);
  const todayDateStr = toLocalDateStr(todayMidnight);
  const startDateStr = toLocalDateStr(startWindow);
  const endDateStr = toLocalDateStr(endWindow);

  const queryParams = new URLSearchParams({
    timeMin: startWindow.toISOString(),
    timeMax: endWindow.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
  });

  const allEvents: GoogleCalendarApiEvent[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const pageParams = new URLSearchParams(queryParams);
    if (pageToken) pageParams.set('pageToken', pageToken);
    const listResp = await calendarFetch<{
      items?: GoogleCalendarApiEvent[];
      nextPageToken?: string;
    }>(accessToken, `/calendars/primary/events?${pageParams.toString()}`);
    if (Array.isArray(listResp.items)) {
      allEvents.push(...listResp.items);
    }
    if (!listResp.nextPageToken) break;
    pageToken = listResp.nextPageToken;
  }

  const externalEvents = mapGoogleEventsToCalendarItems({
    events: allEvents,
    uid,
    householdId,
    defaultComplexity,
    existingEvents: existingCalendarEvents,
  });

  // Map existing Bandwidth-managed events by taskId
  const managedByTaskId = new Map<string, GoogleCalendarApiEvent>();
  for (const ev of allEvents) {
    const taskId = ev.extendedProperties?.private?.bandwidthTaskId;
    if (taskId) {
      managedByTaskId.set(taskId, ev);
    }
  }

  const taskPatches: Array<{ taskId: string; patch: Partial<Task> }> = [];
  let pushedCount = 0;
  let pulledCount = 0;

  const myScheduledOpenTasks = tasks.filter(
    (t) =>
      t.assigneeId === uid &&
      t.status === 'todo' &&
      isActionableTask(t) &&
      t.scheduledDate !== null &&
      t.scheduledDate >= todayDateStr &&
      t.scheduledDate <= endDateStr
  );

  for (const task of myScheduledOpenTasks) {
    const remoteEv = managedByTaskId.get(task.id);

    if (remoteEv) {
      // Pull schedule changes made in Google Calendar if the calendar event differs
      const pullPatch = extractTaskPatchFromGoogleEvent(task, remoteEv);
      if (pullPatch && remoteEv.summary === task.title) {
        taskPatches.push({ taskId: task.id, patch: pullPatch });
        pulledCount++;
      } else if (remoteEv.summary !== task.title || pullPatch) {
        const body = buildGoogleEventBodyFromTask(task);
        await calendarFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/primary/events/${encodeURIComponent(remoteEv.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(body),
          }
        );
        if (task.googleCalendarEventId !== remoteEv.id) {
          taskPatches.push({ taskId: task.id, patch: { googleCalendarEventId: remoteEv.id } });
        }
        pushedCount++;
      }
      continue;
    }

    // Create new event on Google Calendar if not yet created
    if (!task.googleCalendarEventId) {
      const body = buildGoogleEventBodyFromTask(task);
      const created = await calendarFetch<GoogleCalendarApiEvent>(
        accessToken,
        '/calendars/primary/events',
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      if (created.id) {
        taskPatches.push({ taskId: task.id, patch: { googleCalendarEventId: created.id } });
        pushedCount++;
      }
    }
  }

  return {
    externalEvents,
    taskPatches,
    pushedCount,
    pulledCount,
    syncStartDate: startDateStr,
    syncEndDate: endDateStr,
  };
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
