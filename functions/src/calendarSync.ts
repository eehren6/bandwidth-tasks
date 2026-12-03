import * as crypto from 'crypto';
import * as admin from 'firebase-admin';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';

const GOOGLE_OAUTH_CLIENT_ID = defineSecret('GOOGLE_OAUTH_CLIENT_ID');
const GOOGLE_OAUTH_CLIENT_SECRET = defineSecret('GOOGLE_OAUTH_CLIENT_SECRET');

const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
];
const MAX_BATCH_OPS = 450;
const PAST_DAYS_WINDOW = 30;
const FUTURE_DAYS_WINDOW = 60;
const TASK_PAST_DAYS_WINDOW = 7;

export interface AvailableCalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor?: string;
  accessRole?: string;
}

interface CalendarSecretDoc {
  uid: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  updatedAt: string;
}

interface GoogleCalendarApiEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  updated?: string;
  start?: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  end?: {
    dateTime?: string;
    date?: string;
    timeZone?: string;
  };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

interface GoogleCalendarListItem {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  deleted?: boolean;
  hidden?: boolean;
  backgroundColor?: string;
  accessRole?: string;
}

interface TaskDoc {
  id: string;
  householdId: string;
  assigneeId: string;
  assignmentStatus?: string;
  title: string;
  notes?: string;
  status: 'todo' | 'done';
  scheduledDate: string | null;
  scheduledTime: string | null;
  durationMinutes: number | null;
  googleCalendarEventId?: string | null;
  googleCalendarSyncedAt?: string | null;
  updatedAt?: string;
}

function getRedirectUri(): string {
  if (process.env.GOOGLE_OAUTH_REDIRECT_URI) {
    return process.env.GOOGLE_OAUTH_REDIRECT_URI;
  }
  const projectId = process.env.GCLOUD_PROJECT || 'bandwidth-tasks-app';
  return `https://${projectId}.web.app/api/gcal-oauth-callback`;
}

function signState(payload: Record<string, unknown>, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyState(state: string, secret: string): Record<string, unknown> | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isActionableTask(task: Pick<TaskDoc, 'assignmentStatus'>): boolean {
  return task.assignmentStatus !== 'pending' && task.assignmentStatus !== 'declined';
}

export function stripCompletedPrefix(summary: string): string {
  return summary.replace(/^✓\s*/, '').trim();
}

export function formatTaskEventTitle(title: string, status: string): string {
  const clean = stripCompletedPrefix(title || 'Task');
  return status === 'done' ? `✓ ${clean}` : clean;
}

function getLocalDateTimeParts(
  date: Date,
  timeZone: string
): { dateStr: string; timeStr: string } {
  const safeTz = timeZone || 'UTC';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hour = String(Number(get('hour')) % 24).padStart(2, '0');
    return {
      dateStr: `${get('year')}-${get('month')}-${get('day')}`,
      timeStr: `${hour}:${get('minute')}`,
    };
  } catch {
    const iso = date.toISOString();
    return {
      dateStr: iso.slice(0, 10),
      timeStr: iso.slice(11, 16),
    };
  }
}

function shiftDateYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function addMinutesToWallClock(
  dateStr: string,
  timeStr: string,
  durationMinutes: number
): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0) + durationMinutes * 60_000;
  const end = new Date(utcMs);
  const ey = end.getUTCFullYear();
  const em = String(end.getUTCMonth() + 1).padStart(2, '0');
  const ed = String(end.getUTCDate()).padStart(2, '0');
  const eh = String(end.getUTCHours()).padStart(2, '0');
  const emin = String(end.getUTCMinutes()).padStart(2, '0');
  return `${ey}-${em}-${ed}T${eh}:${emin}:00`;
}

function buildGoogleEventBodyFromTask(task: TaskDoc, timeZone: string): Record<string, unknown> {
  const scheduledDate = task.scheduledDate!;
  const body: Record<string, unknown> = {
    summary: formatTaskEventTitle(task.title, task.status),
    description: task.notes || '',
    extendedProperties: {
      private: {
        bandwidthTaskId: task.id,
      },
    },
  };

  if (task.scheduledTime) {
    const duration = Math.max(15, task.durationMinutes || 30);
    body.start = {
      dateTime: `${scheduledDate}T${task.scheduledTime}:00`,
      timeZone,
    };
    body.end = {
      dateTime: addMinutesToWallClock(scheduledDate, task.scheduledTime, duration),
      timeZone,
    };
  } else {
    body.start = { date: scheduledDate };
    body.end = { date: shiftDateYmd(scheduledDate, 1) };
  }

  return body;
}

function sanitizeDocId(uid: string, calendarId: string, eventId: string): string {
  const cleanEvent = eventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (calendarId === 'primary') {
    return `${uid}_${cleanEvent}`;
  }
  const calHash = crypto.createHash('sha1').update(calendarId).digest('hex').slice(0, 8);
  return `${uid}_${calHash}_${cleanEvent}`;
}

async function commitInChunks(
  db: FirebaseFirestore.Firestore,
  ops: Array<(batch: FirebaseFirestore.WriteBatch) => void>
): Promise<void> {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + MAX_BATCH_OPS)) {
      op(batch);
    }
    await batch.commit();
  }
}

async function refreshAccessToken(
  db: FirebaseFirestore.Firestore,
  uid: string,
  secretDoc: CalendarSecretDoc,
  clientId: string,
  clientSecret: string
): Promise<string> {
  if (secretDoc.accessToken && Date.now() < secretDoc.expiresAt - 120_000) {
    return secretDoc.accessToken;
  }
  if (!secretDoc.refreshToken) {
    throw new Error('NO_REFRESH_TOKEN');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: secretDoc.refreshToken,
    grant_type: 'refresh_token',
  });

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    if (resp.status === 400 && errText.includes('invalid_grant')) {
      // Refresh token was revoked by user; mark disconnected cleanly
      await db.collection('calendarSecrets').doc(uid).delete().catch(() => undefined);
      await db
        .collection('users')
        .doc(uid)
        .set({ calendarBackendConnected: false, calendarSyncEnabled: false }, { merge: true })
        .catch(() => undefined);
      throw new Error('GOOGLE_TOKEN_REVOKED');
    }
    throw new Error(`Google token refresh failed (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Google token refresh did not return an access_token');
  }

  const expiresAt = Date.now() + (data.expires_in || 3500) * 1000;
  await db.collection('calendarSecrets').doc(uid).set(
    {
      accessToken: data.access_token,
      expiresAt,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  return data.access_token;
}

async function getValidAccessTokenForUser(
  db: FirebaseFirestore.Firestore,
  uid: string,
  clientId: string,
  clientSecret: string
): Promise<string | null> {
  const snap = await db.collection('calendarSecrets').doc(uid).get();
  if (!snap.exists) return null;
  const secretDoc = snap.data() as CalendarSecretDoc;
  if (!secretDoc.refreshToken && !secretDoc.accessToken) return null;
  return refreshAccessToken(db, uid, secretDoc, clientId, clientSecret);
}

async function calendarApiFetch<T>(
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

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`Google Calendar API (${res.status}): ${text.slice(0, 180)}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) {
    return {} as T;
  }
  return (await res.json()) as T;
}

async function fetchUserCalendarList(accessToken: string): Promise<AvailableCalendarInfo[]> {
  const resp = await calendarApiFetch<{ items?: GoogleCalendarListItem[] }>(
    accessToken,
    '/users/me/calendarList?showHidden=false'
  );
  const items = Array.isArray(resp.items) ? resp.items : [];
  return items
    .filter((c) => c.id && !c.deleted && !c.hidden)
    .map((c) => ({
      id: c.primary ? 'primary' : c.id,
      summary: (c.summaryOverride || c.summary || c.id).trim(),
      primary: Boolean(c.primary),
      ...(c.backgroundColor ? { backgroundColor: c.backgroundColor } : {}),
      ...(c.accessRole ? { accessRole: c.accessRole } : {}),
    }))
    .sort((a, b) => {
      if (a.primary && !b.primary) return -1;
      if (!a.primary && b.primary) return 1;
      return a.summary.localeCompare(b.summary);
    });
}

function getUserTaskCalendarId(user: FirebaseFirestore.DocumentData): string {
  const raw = typeof user.taskCalendarId === 'string' ? user.taskCalendarId.trim() : '';
  return raw || 'primary';
}

function isAutoPushTasksEnabled(user: FirebaseFirestore.DocumentData): boolean {
  return user.calendarTaskPushMode !== 'manual';
}

function getUserTimeZone(user: FirebaseFirestore.DocumentData): string {
  return (
    (typeof user.timezone === 'string' && user.timezone.trim()) ||
    (typeof user.morningBriefing?.timezone === 'string' && user.morningBriefing.timezone.trim()) ||
    'America/New_York'
  );
}

function eventDiffersFromTask(
  task: TaskDoc,
  ev: GoogleCalendarApiEvent,
  timeZone: string
): boolean {
  const expectedTitle = formatTaskEventTitle(task.title, task.status);
  if ((ev.summary || '').trim() !== expectedTitle) return true;
  if ((ev.description || '').trim() !== (task.notes || '').trim()) return true;

  if (task.scheduledTime) {
    if (!ev.start?.dateTime || !ev.end?.dateTime) return true;
    const startDt = new Date(ev.start.dateTime);
    const endDt = new Date(ev.end.dateTime);
    if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) return true;
    const localStart = getLocalDateTimeParts(startDt, timeZone);
    const dur = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60_000));
    const expectedDur = Math.max(15, task.durationMinutes || 30);
    if (
      localStart.dateStr !== task.scheduledDate ||
      localStart.timeStr !== task.scheduledTime ||
      dur !== expectedDur
    ) {
      return true;
    }
    return false;
  } else {
    if (!ev.start?.date) return true;
    if (ev.start.date !== task.scheduledDate) return true;
    return false;
  }
}

function buildPullPatchFromGoogleEvent(
  task: TaskDoc,
  ev: GoogleCalendarApiEvent,
  timeZone: string,
  nowIso: string
): Record<string, unknown> | null {
  if (ev.status === 'cancelled') {
    if (!task.googleCalendarEventId) return null;
    return {
      googleCalendarEventId: null,
      googleCalendarSyncedAt: nowIso,
      updatedAt: nowIso,
    };
  }

  const patch: Record<string, unknown> = {
    googleCalendarEventId: ev.id,
    googleCalendarSyncedAt: nowIso,
    updatedAt: nowIso,
  };
  let changed = task.googleCalendarEventId !== ev.id;

  const evCleanTitle = stripCompletedPrefix(ev.summary || '');
  if (evCleanTitle && evCleanTitle !== stripCompletedPrefix(task.title || '')) {
    patch.title = evCleanTitle;
    changed = true;
  }

  const evNotes = (ev.description || '').trim();
  if (evNotes !== (task.notes || '').trim()) {
    patch.notes = ev.description || '';
    changed = true;
  }

  if (ev.start?.dateTime && ev.end?.dateTime) {
    const startDt = new Date(ev.start.dateTime);
    const endDt = new Date(ev.end.dateTime);
    if (!Number.isNaN(startDt.getTime()) && !Number.isNaN(endDt.getTime())) {
      const localStart = getLocalDateTimeParts(startDt, timeZone);
      const dur = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60_000));
      if (localStart.dateStr !== task.scheduledDate) {
        patch.scheduledDate = localStart.dateStr;
        changed = true;
      }
      if (localStart.timeStr !== task.scheduledTime) {
        patch.scheduledTime = localStart.timeStr;
        changed = true;
      }
      if ((task.durationMinutes || 30) !== dur) {
        patch.durationMinutes = dur;
        changed = true;
      }
    }
  } else if (ev.start?.date) {
    if (ev.start.date !== task.scheduledDate) {
      patch.scheduledDate = ev.start.date;
      changed = true;
    }
    if (task.scheduledTime !== null) {
      patch.scheduledTime = null;
      changed = true;
    }
  }

  return changed ? patch : null;
}

export async function syncUserGoogleCalendar(
  uid: string,
  clientId: string,
  clientSecret: string,
  overrideTimezone?: string,
  overrides?: {
    selectedCalendarIds?: string[];
    taskCalendarId?: string;
  }
): Promise<{
  externalCount: number;
  pushedCount: number;
  pulledCount: number;
  lastSyncedAt: string;
  availableCalendars: AvailableCalendarInfo[];
}> {
  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    throw new Error('User profile not found');
  }
  const user = userSnap.data() || {};
  const householdId = String(user.householdId || `hh-${uid}`);
  const timeZone = overrideTimezone?.trim() || getUserTimeZone(user);
  const defaultComplexity = user.bandwidth?.defaultCalendarComplexity || 'medium';

  const accessToken = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
  if (!accessToken) {
    throw new Error('CALENDAR_NOT_CONNECTED');
  }

  const availableCalendars = await fetchUserCalendarList(accessToken);
  const rawSelected: string[] =
    Array.isArray(overrides?.selectedCalendarIds) && overrides!.selectedCalendarIds!.length > 0
      ? overrides!.selectedCalendarIds!
      : Array.isArray(user.selectedCalendarIds) && user.selectedCalendarIds.length > 0
        ? user.selectedCalendarIds
        : ['primary'];
  // Ensure every selected calendar still exists in availableCalendars (or is 'primary')
  const availableMap = new Map(availableCalendars.map((c) => [c.id, c]));
  const selectedIds = Array.from(
    new Set(rawSelected.filter((id) => id === 'primary' || availableMap.has(id)))
  );
  if (selectedIds.length === 0) {
    selectedIds.push('primary');
  }
  const rawTaskCalId = overrides?.taskCalendarId?.trim() || getUserTaskCalendarId(user);
  const taskCalendarId =
    rawTaskCalId === 'primary' || availableMap.has(rawTaskCalId) ? rawTaskCalId : 'primary';

  const now = new Date();
  const nowIso = now.toISOString();
  const { dateStr: todayStr } = getLocalDateTimeParts(now, timeZone);
  const startDateStr = shiftDateYmd(todayStr, -PAST_DAYS_WINDOW);
  const endDateStr = shiftDateYmd(todayStr, FUTURE_DAYS_WINDOW);
  const taskStartDateStr = shiftDateYmd(todayStr, -TASK_PAST_DAYS_WINDOW);

  const timeMin = new Date(now.getTime() - (PAST_DAYS_WINDOW + 1) * 86_400_000).toISOString();
  const timeMax = new Date(now.getTime() + (FUTURE_DAYS_WINDOW + 1) * 86_400_000).toISOString();

  // Load existing calendarEvents for this user to preserve complexity & excludeFromBandwidth overrides
  const existingEventsSnap = await db
    .collection('calendarEvents')
    .where('uid', '==', uid)
    .get();
  const existingById = new Map<string, FirebaseFirestore.DocumentData>();
  existingEventsSnap.docs.forEach((d) => existingById.set(d.id, d.data()));

  // Fetch events from all selected calendars + always include taskCalendarId for task 2-way sync
  const calendarsToFetch = Array.from(new Set([taskCalendarId, ...selectedIds]));
  const selectedSet = new Set(selectedIds);
  const nextExternalEvents = new Map<string, Record<string, unknown>>();
  const managedByTaskId = new Map<string, GoogleCalendarApiEvent>();

  for (const calId of calendarsToFetch) {
    const query = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      showDeleted: calId === taskCalendarId ? 'true' : 'false',
    });

    let items: GoogleCalendarApiEvent[] = [];
    try {
      const resp = await calendarApiFetch<{ items?: GoogleCalendarApiEvent[] }>(
        accessToken,
        `/calendars/${encodeURIComponent(calId)}/events?${query.toString()}`
      );
      items = Array.isArray(resp.items) ? resp.items : [];
    } catch (err) {
      console.error(`Failed fetching calendar ${calId} for user ${uid}:`, err);
      if (calId === taskCalendarId) throw err;
      continue;
    }

    const calMeta = availableMap.get(calId);
    const calName = calMeta?.summary || (calId === 'primary' ? 'Google Calendar' : calId);

    for (const ev of items) {
      if (!ev.id) continue;
      const managedTaskId = ev.extendedProperties?.private?.bandwidthTaskId;
      if (managedTaskId) {
        if (calId === taskCalendarId) {
          managedByTaskId.set(managedTaskId, ev);
        }
        continue;
      }

      if (!selectedSet.has(calId)) continue;
      if (ev.status === 'cancelled') continue;
      if (!ev.start?.dateTime || !ev.end?.dateTime) continue;

      const startDt = new Date(ev.start.dateTime);
      const endDt = new Date(ev.end.dateTime);
      if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) continue;

      const localStart = getLocalDateTimeParts(startDt, timeZone);
      const localEnd = getLocalDateTimeParts(endDt, timeZone);
      if (localStart.dateStr < startDateStr || localStart.dateStr > endDateStr) continue;

      const durationMinutes = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60_000));
      const docId = sanitizeDocId(uid, calId, ev.id);
      const existing = existingById.get(docId);

      nextExternalEvents.set(docId, {
        id: docId,
        uid,
        householdId,
        date: localStart.dateStr,
        startTime: localStart.timeStr,
        endTime: localEnd.timeStr,
        durationMinutes,
        title: ev.summary?.trim() || 'Calendar Event',
        complexity: existing?.complexity || defaultComplexity,
        excludeFromBandwidth: existing?.excludeFromBandwidth ?? false,
        calendarName: calName,
        calendarId: calId,
        isAppManagedTask: false,
        googleEventId: ev.id,
        htmlLink: ev.htmlLink ?? existing?.htmlLink ?? null,
      });
    }
  }

  // Diff external calendar events inside the sync window
  const writeOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const [docId, oldEv] of existingById.entries()) {
    if (oldEv.isAppManagedTask) continue;
    const oldDate = String(oldEv.date || '');
    if (oldDate >= startDateStr && oldDate <= endDateStr && !nextExternalEvents.has(docId)) {
      writeOps.push((batch) => batch.delete(db.collection('calendarEvents').doc(docId)));
    }
  }
  for (const [docId, evData] of nextExternalEvents.entries()) {
    writeOps.push((batch) => batch.set(db.collection('calendarEvents').doc(docId), evData));
  }

  // 2-way task sync for this user's scheduled tasks
  const tasksSnap = await db.collection('tasks').where('assigneeId', '==', uid).get();
  let pushedCount = 0;
  let pulledCount = 0;

  for (const docSnap of tasksSnap.docs) {
    const task = { id: docSnap.id, ...(docSnap.data() as Omit<TaskDoc, 'id'>) };
    if (!isActionableTask(task)) continue;

    const remoteEv = managedByTaskId.get(task.id);
    const inTaskWindow =
      Boolean(task.scheduledDate) &&
      task.scheduledDate! >= taskStartDateStr &&
      task.scheduledDate! <= endDateStr;

    if (remoteEv) {
      if (remoteEv.status === 'cancelled') {
        if (task.googleCalendarEventId) {
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: null,
              googleCalendarSyncedAt: nowIso,
              updatedAt: nowIso,
            })
          );
          pulledCount++;
        }
        continue;
      }

      if (!task.scheduledDate) {
        // Task was unscheduled locally -> remove calendar event
        await calendarApiFetch(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalendarId)}/events/${encodeURIComponent(remoteEv.id)}`,
          { method: 'DELETE' }
        ).catch(() => undefined);
        if (task.googleCalendarEventId) {
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: null,
              googleCalendarSyncedAt: nowIso,
            })
          );
        }
        pushedCount++;
        continue;
      }

      if (eventDiffersFromTask(task, remoteEv, timeZone)) {
        const evUpdatedMs = Date.parse(remoteEv.updated || '') || 0;
        const taskUpdatedMs = Date.parse(task.updatedAt || '') || 0;
        const lastSyncedMs = Date.parse(task.googleCalendarSyncedAt || '') || 0;

        if (evUpdatedMs > Math.max(taskUpdatedMs, lastSyncedMs) + 2000) {
          // Google Calendar was edited more recently -> pull into Bandwidth
          const pullPatch = buildPullPatchFromGoogleEvent(task, remoteEv, timeZone, nowIso);
          if (pullPatch) {
            writeOps.push((batch) => batch.update(docSnap.ref, pullPatch));
            pulledCount++;
          }
        } else {
          // Bandwidth was edited more recently -> push to Google Calendar
          const body = buildGoogleEventBodyFromTask(task, timeZone);
          await calendarApiFetch<GoogleCalendarApiEvent>(
            accessToken,
            `/calendars/${encodeURIComponent(taskCalendarId)}/events/${encodeURIComponent(remoteEv.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify(body),
            }
          );
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: remoteEv.id,
              googleCalendarSyncedAt: nowIso,
            })
          );
          pushedCount++;
        }
      } else if (task.googleCalendarEventId !== remoteEv.id) {
        writeOps.push((batch) =>
          batch.update(docSnap.ref, {
            googleCalendarEventId: remoteEv.id,
            googleCalendarSyncedAt: nowIso,
          })
        );
      }
      continue;
    }

    // No remote event found in window: push open scheduled tasks only when auto-push mode is active
    if (
      isAutoPushTasksEnabled(user) &&
      task.status === 'todo' &&
      inTaskWindow &&
      !task.googleCalendarEventId
    ) {
      const body = buildGoogleEventBodyFromTask(task, timeZone);
      const created = await calendarApiFetch<GoogleCalendarApiEvent>(
        accessToken,
        `/calendars/${encodeURIComponent(taskCalendarId)}/events`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      if (created.id) {
        writeOps.push((batch) =>
          batch.update(docSnap.ref, {
            googleCalendarEventId: created.id,
            googleCalendarSyncedAt: nowIso,
          })
        );
        pushedCount++;
      }
    }
  }

  writeOps.push((batch) =>
    batch.set(
      userRef,
      {
        availableCalendars,
        selectedCalendarIds: selectedIds,
        taskCalendarId,
        lastCalendarSyncAt: nowIso,
        calendarBackendConnected: true,
        ...(overrideTimezone?.trim() ? { timezone: overrideTimezone.trim() } : {}),
      },
      { merge: true }
    )
  );

  await commitInChunks(db, writeOps);

  return {
    externalCount: nextExternalEvents.size,
    pushedCount,
    pulledCount,
    lastSyncedAt: nowIso,
    availableCalendars,
  };
}

/**
 * 1. Start server-side Google Calendar OAuth (returns consent URL with signed state)
 */
export const startGoogleCalendarOAuth = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to connect Google Calendar.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError(
        'failed-precondition',
        'Google Calendar OAuth secrets are not configured on the server yet.'
      );
    }

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : '';
    const state = signState(
      {
        uid: request.auth.uid,
        tz,
        exp: Date.now() + 10 * 60 * 1000,
      },
      clientSecret
    );

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri(),
      response_type: 'code',
      scope: OAUTH_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });

    return {
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    };
  }
);

function renderOAuthResultHtml(title: string, message: string, success: boolean): string {
  const accent = success ? '#1a73e8' : '#b3261e';
  const appUrl = `https://${process.env.GCLOUD_PROJECT || 'bandwidth-tasks-app'}.web.app/`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8f9fa; color: #1f1f1f; padding: 20px; }
    .card { background: #fff; border-radius: 16px; padding: 28px 24px; max-width: 420px; width: 100%; box-shadow: 0 4px 20px rgba(0,0,0,0.08); text-align: center; }
    h1 { font-size: 20px; margin: 0 0 10px; color: ${accent}; }
    p { font-size: 14px; color: #5f6368; line-height: 1.5; margin: 0 0 20px; }
    .btn { display: inline-block; background: ${accent}; color: #fff; text-decoration: none; padding: 10px 20px; border-radius: 999px; font-weight: 600; font-size: 14px; border: none; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
    <a class="btn" href="${appUrl}" onclick="if (window.opener) { window.close(); return false; }">Return to Bandwidth</a>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({ type: 'BANDWIDTH_GCAL_OAUTH_DONE', success: ${success ? 'true' : 'false'} }, '*');
        ${success ? 'setTimeout(function() { try { window.close(); } catch (e) {} }, 1200);' : ''}
      } else if (${success ? 'true' : 'false'}) {
        setTimeout(function() { window.location.replace(${JSON.stringify(appUrl)}); }, 1500);
      }
    } catch (e) {}
  </script>
</body>
</html>`;
}

/**
 * 2. Google Calendar OAuth Callback (exchanges code for refresh token + runs initial sync)
 */
export const googleCalendarOAuthCallback = onRequest(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET], cors: false },
  async (req, res) => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errorParam) {
      res
        .status(400)
        .send(renderOAuthResultHtml('Connection Cancelled', `Google returned: ${errorParam}`, false));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateRaw = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !stateRaw) {
      res
        .status(400)
        .send(renderOAuthResultHtml('Invalid Request', 'Missing authorization code or state.', false));
      return;
    }

    const state = verifyState(stateRaw, clientSecret);
    if (!state || typeof state.uid !== 'string') {
      res
        .status(400)
        .send(
          renderOAuthResultHtml(
            'Session Expired',
            'Your authorization link expired. Please tap Connect Google Calendar again in Bandwidth.',
            false
          )
        );
      return;
    }

    const uid = state.uid;
    const tz = typeof state.tz === 'string' ? state.tz : '';

    try {
      const tokenBody = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(),
        grant_type: 'authorization_code',
      });

      const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      if (!tokenResp.ok) {
        const errText = await tokenResp.text().catch(() => '');
        console.error('OAuth code exchange failed:', tokenResp.status, errText);
        res
          .status(400)
          .send(
            renderOAuthResultHtml(
              'Connection Failed',
              'Could not exchange Google authorization code. Please try connecting again.',
              false
            )
          );
        return;
      }

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };

      const db = admin.firestore();
      const secretRef = db.collection('calendarSecrets').doc(uid);
      const existingSecret = await secretRef.get();
      const refreshToken =
        tokenData.refresh_token || (existingSecret.data()?.refreshToken as string | undefined) || '';

      if (!tokenData.access_token || !refreshToken) {
        res
          .status(400)
          .send(
            renderOAuthResultHtml(
              'Missing Refresh Token',
              'Google did not return offline access. Please remove Bandwidth from your Google Account permissions and reconnect.',
              false
            )
          );
        return;
      }

      const nowIso = new Date().toISOString();
      await secretRef.set({
        uid,
        accessToken: tokenData.access_token,
        refreshToken,
        expiresAt: Date.now() + (tokenData.expires_in || 3500) * 1000,
        updatedAt: nowIso,
      });

      await db.collection('users').doc(uid).set(
        {
          calendarSyncEnabled: true,
          calendarBackendConnected: true,
          ...(tz ? { timezone: tz } : {}),
        },
        { merge: true }
      );

      // Run initial 2-way sync right away
      await syncUserGoogleCalendar(uid, clientId, clientSecret, tz || undefined);

      res
        .status(200)
        .send(
          renderOAuthResultHtml(
            'Google Calendar Connected!',
            'Your 2-way sync is active and will stay synced automatically in the background. You can return to Bandwidth now.',
            true
          )
        );
    } catch (err) {
      console.error('OAuth callback error:', err);
      res
        .status(500)
        .send(
          renderOAuthResultHtml(
            'Sync Error',
            'Connected, but an error occurred during the initial sync. Return to Bandwidth and tap Sync Now.',
            false
          )
        );
    }
  }
);

/**
 * 3. On-Demand 2-Way Calendar Sync (Callable from Web & Android, zero popups!)
 */
export const syncGoogleCalendar = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to sync Google Calendar.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError('failed-precondition', 'Google Calendar OAuth secrets are not configured.');
    }

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
    const selectedCalendarIds = Array.isArray(request.data?.selectedCalendarIds)
      ? (request.data.selectedCalendarIds as unknown[]).map(String).filter(Boolean)
      : undefined;
    const taskCalendarId =
      typeof request.data?.taskCalendarId === 'string' ? request.data.taskCalendarId.trim() : undefined;
    try {
      const result = await syncUserGoogleCalendar(request.auth.uid, clientId, clientSecret, tz, {
        selectedCalendarIds,
        taskCalendarId,
      });
      return { ok: true, ...result };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Calendar sync failed';
      if (msg === 'CALENDAR_NOT_CONNECTED' || msg === 'GOOGLE_TOKEN_REVOKED') {
        throw new HttpsError('failed-precondition', 'CALENDAR_NOT_CONNECTED');
      }
      throw new HttpsError('internal', msg);
    }
  }
);

/**
 * 4. Disconnect Google Calendar (Revokes token + deletes server-only calendarSecrets/{uid})
 */
export const disconnectGoogleCalendarServer = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in first.');
    }
    const uid = request.auth.uid;
    const db = admin.firestore();
    const secretRef = db.collection('calendarSecrets').doc(uid);
    const snap = await secretRef.get();
    if (snap.exists) {
      const data = snap.data() as CalendarSecretDoc;
      const tokenToRevoke = data.refreshToken || data.accessToken;
      if (tokenToRevoke) {
        await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenToRevoke)}`, {
          method: 'POST',
        }).catch(() => undefined);
      }
      await secretRef.delete();
    }

    await db.collection('users').doc(uid).set(
      {
        calendarSyncEnabled: false,
        calendarBackendConnected: false,
      },
      { merge: true }
    );

    return { ok: true };
  }
);

/**
 * 5. Background 2-Way Calendar Sync (Every 15 minutes for all connected users)
 */
export const scheduledGoogleCalendarSync = onSchedule(
  {
    schedule: 'every 15 minutes',
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async () => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const db = admin.firestore();
    const secretsSnap = await db.collection('calendarSecrets').get();
    for (const secretDoc of secretsSnap.docs) {
      const uid = secretDoc.id;
      try {
        const userSnap = await db.collection('users').doc(uid).get();
        if (!userSnap.exists || !userSnap.data()?.calendarSyncEnabled) continue;
        await syncUserGoogleCalendar(uid, clientId, clientSecret);
      } catch (err) {
        console.error(`Scheduled calendar sync failed for user ${uid}:`, err);
      }
    }
  }
);

function taskSyncFieldsUnchanged(before: TaskDoc, after: TaskDoc): boolean {
  return (
    before.title === after.title &&
    (before.notes || '') === (after.notes || '') &&
    before.status === after.status &&
    before.scheduledDate === after.scheduledDate &&
    before.scheduledTime === after.scheduledTime &&
    (before.durationMinutes || null) === (after.durationMinutes || null) &&
    before.assigneeId === after.assigneeId &&
    (before.assignmentStatus || 'accepted') === (after.assignmentStatus || 'accepted')
  );
}

/**
 * 6. Real-Time Task -> Google Calendar Push (Firestore Trigger)
 * Immediately creates, updates (including ✓ prefix on completion), or deletes
 * Google Calendar events when a task is created, edited, completed, reopened,
 * unscheduled, reassigned, or deleted.
 */
export const onTaskWrittenCalendarSync = onDocumentWritten(
  {
    document: 'tasks/{taskId}',
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async (event) => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const beforeSnap = event.data?.before;
    const afterSnap = event.data?.after;
    const before = beforeSnap?.exists ? ({ id: beforeSnap.id, ...(beforeSnap.data() as Omit<TaskDoc, 'id'>) }) : null;
    const after = afterSnap?.exists ? ({ id: afterSnap.id, ...(afterSnap.data() as Omit<TaskDoc, 'id'>) }) : null;

    // Loop prevention: if only calendar metadata / updatedAt changed, skip
    if (before && after && taskSyncFieldsUnchanged(before, after)) {
      return;
    }

    const db = admin.firestore();

    // Helper to delete a Google Calendar event on a specific user's configured task calendar
    const deleteEventForUser = async (uid: string, googleEventId: string) => {
      try {
        const token = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
        if (!token) return;
        const uSnap = await db.collection('users').doc(uid).get();
        const calId = getUserTaskCalendarId(uSnap.data() || {});
        await calendarApiFetch(
          token,
          `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(googleEventId)}`,
          { method: 'DELETE' }
        );
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 404 && status !== 410) {
          console.error(`Failed deleting calendar event ${googleEventId} for user ${uid}:`, err);
        }
      }
    };

    // Case 1: Task deleted -> delete its calendar event
    if (before && !after) {
      if (before.googleCalendarEventId && before.assigneeId) {
        await deleteEventForUser(before.assigneeId, before.googleCalendarEventId);
      }
      return;
    }

    if (!after) return;

    // Case 2: Task was reassigned to a different user -> delete event from old assignee's calendar
    let currentEventId = after.googleCalendarEventId || null;
    if (before && before.assigneeId !== after.assigneeId && before.googleCalendarEventId) {
      await deleteEventForUser(before.assigneeId, before.googleCalendarEventId);
      currentEventId = null;
    }

    // Check if current assignee has server-side calendar sync enabled
    const userSnap = await db.collection('users').doc(after.assigneeId).get();
    if (!userSnap.exists) return;
    const user = userSnap.data() || {};
    if (!user.calendarSyncEnabled) return;

    const accessToken = await getValidAccessTokenForUser(db, after.assigneeId, clientId, clientSecret);
    if (!accessToken) return;

    const timeZone = getUserTimeZone(user);
    const taskCalId = getUserTaskCalendarId(user);
    const nowIso = new Date().toISOString();
    const shouldHaveEvent = Boolean(after.scheduledDate) && isActionableTask(after);

    // Case 3: Unscheduled or pending/declined -> delete existing event and clear link
    if (!shouldHaveEvent) {
      if (currentEventId) {
        await deleteEventForUser(after.assigneeId, currentEventId);
        await afterSnap!.ref.update({
          googleCalendarEventId: null,
          googleCalendarSyncedAt: nowIso,
        });
      }
      return;
    }

    const body = buildGoogleEventBodyFromTask(after, timeZone);

    // Case 4: Existing linked event -> PATCH (updates title with ✓ on done, notes, date/time/duration)
    if (currentEventId) {
      try {
        await calendarApiFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalId)}/events/${encodeURIComponent(currentEventId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify(body),
          }
        );
        await afterSnap!.ref.update({
          googleCalendarSyncedAt: nowIso,
        });
        return;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 404 && status !== 410) {
          console.error(`Failed patching calendar event ${currentEventId}:`, err);
          return;
        }
        // Event was deleted externally; fall through to recreate only if task is still open
        currentEventId = null;
      }
    }

    // Case 5: No event yet -> create one for open scheduled tasks only when auto-push mode is enabled
    if (after.status === 'todo' && isAutoPushTasksEnabled(user)) {
      try {
        const created = await calendarApiFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalId)}/events`,
          {
            method: 'POST',
            body: JSON.stringify(body),
          }
        );
        if (created.id) {
          await afterSnap!.ref.update({
            googleCalendarEventId: created.id,
            googleCalendarSyncedAt: nowIso,
          });
        }
      } catch (err) {
        console.error(`Failed creating calendar event for task ${after.id}:`, err);
      }
    }
  }
);

/**
 * 7. Manual Push Single Task -> Google Calendar (Callable for "Add to Cal" button)
 */
export const pushTaskToGoogleCalendar = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first.');
    }
    const uid = request.auth.uid;
    const taskId = typeof request.data?.taskId === 'string' ? request.data.taskId.trim() : '';
    if (!taskId) {
      throw new HttpsError('invalid-argument', 'Missing taskId.');
    }

    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError('failed-precondition', 'Google Calendar OAuth secrets are not configured.');
    }

    const db = admin.firestore();
    const [userSnap, taskSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('tasks').doc(taskId).get(),
    ]);

    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User profile not found.');
    }
    if (!taskSnap.exists) {
      throw new HttpsError('not-found', 'Task not found.');
    }

    const user = userSnap.data() || {};
    const task = { id: taskSnap.id, ...(taskSnap.data() as Omit<TaskDoc, 'id'>) };
    if (task.assigneeId !== uid) {
      throw new HttpsError('permission-denied', 'You can only push tasks assigned to you.');
    }
    if (!task.scheduledDate) {
      throw new HttpsError('failed-precondition', 'Schedule a date on this task before adding it to Google Calendar.');
    }

    const accessToken = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
    if (!accessToken) {
      throw new HttpsError('failed-precondition', 'CALENDAR_NOT_CONNECTED');
    }

    const timeZone =
      (typeof request.data?.timezone === 'string' && request.data.timezone.trim()) ||
      getUserTimeZone(user);
    const taskCalId = getUserTaskCalendarId(user);
    const body = buildGoogleEventBodyFromTask(task, timeZone);
    const nowIso = new Date().toISOString();

    let eventId = task.googleCalendarEventId || null;
    if (eventId) {
      try {
        await calendarApiFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalId)}/events/${encodeURIComponent(eventId)}`,
          { method: 'PATCH', body: JSON.stringify(body) }
        );
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 410) {
          eventId = null;
        } else {
          throw new HttpsError('internal', err instanceof Error ? err.message : 'Failed updating event');
        }
      }
    }

    if (!eventId) {
      const created = await calendarApiFetch<GoogleCalendarApiEvent>(
        accessToken,
        `/calendars/${encodeURIComponent(taskCalId)}/events`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      if (!created.id) {
        throw new HttpsError('internal', 'Google Calendar did not return an event ID.');
      }
      eventId = created.id;
    }

    await taskSnap.ref.update({
      googleCalendarEventId: eventId,
      googleCalendarSyncedAt: nowIso,
    });

    return { ok: true, googleCalendarEventId: eventId };
  }
);
