import * as crypto from 'crypto';
import type {
  AvailableCalendarInfo,
  GoogleCalendarApiEvent,
  TaskDoc,
} from './calendarTypes';

export function isActionableTask(task: Pick<TaskDoc, 'assignmentStatus'>): boolean {
  return task.assignmentStatus !== 'pending' && task.assignmentStatus !== 'declined';
}

export function stripCompletedPrefix(summary: string): string {
  return summary.replace(/^✓\s*/, '').trim();
}

export function formatTaskEventTitle(title: string, status: string): string {
  const clean = stripCompletedPrefix(title || 'Task');
  return status === 'done' ? `✓ ${clean}` : clean;
}

export function getLocalDateTimeParts(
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

export function shiftDateYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function addMinutesToWallClock(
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

export function buildGoogleEventBodyFromTask(
  task: TaskDoc,
  timeZone: string
): Record<string, unknown> {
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

export function sanitizeDocId(uid: string, calendarId: string, eventId: string): string {
  const cleanEvent = eventId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (calendarId === 'primary') {
    return `${uid}_${cleanEvent}`;
  }
  const calHash = crypto.createHash('sha1').update(calendarId).digest('hex').slice(0, 8);
  return `${uid}_${calHash}_${cleanEvent}`;
}

export function getUserTaskCalendarId(user: Record<string, unknown>): string {
  const raw = typeof user.taskCalendarId === 'string' ? user.taskCalendarId.trim() : '';
  return raw || 'primary';
}

export function isAutoPushTasksEnabled(user: Record<string, unknown>): boolean {
  return user.calendarTaskPushMode !== 'manual';
}

export function getUserTimeZone(user: Record<string, unknown>): string {
  const morningBriefing = user.morningBriefing as Record<string, unknown> | undefined;
  return (
    (typeof user.timezone === 'string' && user.timezone.trim()) ||
    (typeof morningBriefing?.timezone === 'string' && morningBriefing.timezone.trim()) ||
    'America/New_York'
  );
}

export function resolveSelectedCalendars(
  availableCalendars: AvailableCalendarInfo[],
  overrideSelected?: string[],
  userSelected?: unknown,
  overrideTaskCal?: string,
  user?: Record<string, unknown>
): { selectedIds: string[]; taskCalendarId: string } {
  const rawSelected: string[] =
    Array.isArray(overrideSelected) && overrideSelected.length > 0
      ? overrideSelected
      : Array.isArray(userSelected) && userSelected.length > 0
        ? (userSelected as unknown[]).map(String).filter(Boolean)
        : ['primary'];

  const availableMap = new Map(availableCalendars.map((c) => [c.id, c]));
  const selectedIds = Array.from(
    new Set(rawSelected.filter((id) => id === 'primary' || availableMap.has(id)))
  );
  if (selectedIds.length === 0) {
    selectedIds.push('primary');
  }

  const rawTaskCalId = overrideTaskCal?.trim() || getUserTaskCalendarId(user || {});
  const taskCalendarId =
    rawTaskCalId === 'primary' || availableMap.has(rawTaskCalId) ? rawTaskCalId : 'primary';

  return { selectedIds, taskCalendarId };
}

export function eventDiffersFromTask(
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

export function shouldPullFromGoogleEvent(
  task: Pick<TaskDoc, 'updatedAt' | 'googleCalendarSyncedAt'>,
  ev: Pick<GoogleCalendarApiEvent, 'updated'>
): boolean {
  const evUpdatedMs = Date.parse(ev.updated || '') || 0;
  const taskUpdatedMs = Date.parse(task.updatedAt || '') || 0;
  const lastSyncedMs = Date.parse(task.googleCalendarSyncedAt || '') || 0;
  return evUpdatedMs > Math.max(taskUpdatedMs, lastSyncedMs) + 2000;
}

export function buildPullPatchFromGoogleEvent(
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
      updatedByUid: 'system',
      updatedAt: nowIso,
    };
  }

  const patch: Record<string, unknown> = {
    googleCalendarEventId: ev.id,
    googleCalendarSyncedAt: nowIso,
    updatedByUid: 'system',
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

export function taskSyncFieldsUnchanged(before: TaskDoc, after: TaskDoc): boolean {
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
 * Returns true if a stored calendarEvents document came from Google Calendar
 * (including legacy docs written before the `source` field existed) and should
 * be removed when disconnecting Google Calendar. Preserves separate ICS feeds.
 */
export function isGoogleCalendarEventDoc(data: { source?: unknown } | undefined | null): boolean {
  return data?.source !== 'ics';
}
