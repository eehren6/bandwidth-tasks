import * as admin from 'firebase-admin';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getLocalDateAndMinutes } from './helpers';

export interface RecurrenceRuleDoc {
  mode: 'fixed' | 'after_completion';
  interval: number;
  unit: 'days' | 'weeks' | 'months' | 'years';
  weekdays?: number[];
  anchorDay?: number;
  endDate?: string | null;
}

export interface TaskReminderDoc {
  id: string;
  triggerAt: string;
  targetUid: string;
  sent: boolean;
  note?: string;
}

export interface SubtaskDoc {
  id: string;
  title: string;
  done: boolean;
}

export interface RecurringTaskDoc {
  id: string;
  householdId: string;
  listId: string;
  isPrivate: boolean;
  ownerId: string;
  assigneeId: string;
  assignmentStatus?: 'pending' | 'accepted' | 'declined';
  assignedByUid?: string | null;
  title: string;
  status: 'todo' | 'done';
  archived?: boolean;
  isSomeday?: boolean;
  scheduledDate: string | null;
  recurrence?: RecurrenceRuleDoc | null;
  recurrenceSeriesId?: string | null;
  subtasks?: SubtaskDoc[];
  reminders?: TaskReminderDoc[];
  completedAt?: string | null;
  clearedFromTodayAt?: string | null;
  actualBandwidthPct?: number | null;
  googleCalendarEventId?: string | null;
  googleCalendarSyncedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

function parseYmdUtc(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
}

function formatYmdUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysUtc(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function addMonthsWithAnchorUtc(baseDate: Date, months: number, anchorDay?: number): Date {
  const targetDay = Math.max(1, Math.min(31, anchorDay ?? baseDate.getUTCDate()));
  const rawMonth = baseDate.getUTCMonth() + months;
  const targetYear = baseDate.getUTCFullYear() + Math.floor(rawMonth / 12);
  const targetMonth = ((rawMonth % 12) + 12) % 12;
  const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(targetDay, lastDayOfMonth)));
}

function addYearsWithAnchorUtc(baseDate: Date, years: number, anchorDay?: number): Date {
  const targetDay = Math.max(1, Math.min(31, anchorDay ?? baseDate.getUTCDate()));
  const targetYear = baseDate.getUTCFullYear() + years;
  const targetMonth = baseDate.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return new Date(Date.UTC(targetYear, targetMonth, Math.min(targetDay, lastDayOfMonth)));
}

function addIntervalUtc(
  baseDate: Date,
  interval: number,
  unit: RecurrenceRuleDoc['unit'],
  anchorDay?: number
): Date {
  const safeInterval = Math.max(1, Math.floor(interval || 1));
  switch (unit) {
    case 'days':
      return addDaysUtc(baseDate, safeInterval);
    case 'weeks':
      return addDaysUtc(baseDate, safeInterval * 7);
    case 'months':
      return addMonthsWithAnchorUtc(baseDate, safeInterval, anchorDay);
    case 'years':
      return addYearsWithAnchorUtc(baseDate, safeInterval, anchorDay);
  }
}

export function withAnchorDay(rule: RecurrenceRuleDoc, baseDateStr: string): RecurrenceRuleDoc {
  if (rule.mode !== 'fixed') return rule;
  if (rule.unit !== 'months' && rule.unit !== 'years') return rule;
  if (rule.anchorDay !== undefined) return rule;
  const parsedDay = Number(baseDateStr.slice(8, 10));
  if (!Number.isFinite(parsedDay) || parsedDay < 1 || parsedDay > 31) return rule;
  return { ...rule, anchorDay: parsedDay };
}

export function getNextOccurrenceDate(
  currentScheduledDate: string | null,
  completedDate: string,
  rule: RecurrenceRuleDoc
): string | null {
  const safeInterval = Math.max(1, Math.floor(rule.interval || 1));
  let nextDate: Date;

  if (rule.mode === 'after_completion') {
    nextDate = addIntervalUtc(parseYmdUtc(completedDate), safeInterval, rule.unit);
  } else {
    const anchor = parseYmdUtc(currentScheduledDate || completedDate);
    if (rule.unit === 'weeks' && Array.isArray(rule.weekdays) && rule.weekdays.length > 0) {
      const sortedDays = [...new Set(rule.weekdays)]
        .filter((d) => typeof d === 'number' && d >= 0 && d <= 6)
        .sort((a, b) => a - b);
      if (sortedDays.length > 0) {
        const currentDow = anchor.getUTCDay();
        const laterInSameWeek = sortedDays.find((d) => d > currentDow);
        if (laterInSameWeek !== undefined) {
          nextDate = addDaysUtc(anchor, laterInSameWeek - currentDow);
        } else {
          const startOfWeek = addDaysUtc(anchor, -currentDow);
          const targetWeekStart = addDaysUtc(startOfWeek, safeInterval * 7);
          nextDate = addDaysUtc(targetWeekStart, sortedDays[0]);
        }
      } else {
        nextDate = addIntervalUtc(anchor, safeInterval, rule.unit, rule.anchorDay);
      }
    } else {
      nextDate = addIntervalUtc(anchor, safeInterval, rule.unit, rule.anchorDay);
    }
  }

  const nextStr = formatYmdUtc(nextDate);
  if (rule.endDate && nextStr > rule.endDate) {
    return null;
  }
  return nextStr;
}

export function buildRecurringOccurrenceId(seriesId: string, nextDate: string): string {
  const safeSeries = seriesId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `task-${safeSeries}_${nextDate}`;
}

export function shiftRemindersForNextOccurrence(
  reminders: TaskReminderDoc[] | undefined,
  fromDateStr: string,
  toDateStr: string
): TaskReminderDoc[] {
  if (!Array.isArray(reminders) || reminders.length === 0) return [];
  const fromMs = Date.parse(`${fromDateStr}T00:00:00Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00Z`);
  const deltaMs = !Number.isNaN(fromMs) && !Number.isNaN(toMs) ? toMs - fromMs : 0;

  return reminders.map((rem, idx) => {
    const baseTriggerMs = Date.parse(rem.triggerAt);
    const shiftedTriggerAt =
      !Number.isNaN(baseTriggerMs) && deltaMs !== 0
        ? new Date(baseTriggerMs + deltaMs).toISOString()
        : rem.triggerAt;
    return {
      ...rem,
      id: `rem-${toDateStr}-${idx}-${String(rem.id || '').slice(-6)}`,
      triggerAt: shiftedTriggerAt,
      sent: false,
    };
  });
}

/**
 * Pure builder for the next occurrence document.
 * Preserves the original `ownerId`, and only marks the next occurrence `'accepted'`
 * when the task is self-assigned (`ownerId === assigneeId`) or was already `'accepted'`
 * by the assignee (H2). Otherwise spawns as `'pending'`.
 */
export function buildNextRecurringTaskDoc(
  completedTask: RecurringTaskDoc,
  completedDateStr: string,
  nowIso: string
): { occurrenceId: string; seriesId: string; nextDoc: RecurringTaskDoc } | null {
  if (!completedTask.recurrence) return null;
  const seriesId = completedTask.recurrenceSeriesId || completedTask.id;
  const baseDateStr = completedTask.scheduledDate || completedDateStr;
  const anchoredRule = withAnchorDay(completedTask.recurrence, baseDateStr);
  const nextDate = getNextOccurrenceDate(completedTask.scheduledDate, completedDateStr, anchoredRule);
  if (!nextDate) return null;

  const occurrenceId = buildRecurringOccurrenceId(seriesId, nextDate);
  const subtasks = Array.isArray(completedTask.subtasks)
    ? completedTask.subtasks.map((st) => ({ ...st, done: false }))
    : [];
  const reminders = shiftRemindersForNextOccurrence(completedTask.reminders, baseDateStr, nextDate);
  const isSelfAssigned = completedTask.ownerId === completedTask.assigneeId;
  const nextAssignmentStatus: 'pending' | 'accepted' =
    isSelfAssigned || completedTask.assignmentStatus === 'accepted' ? 'accepted' : 'pending';

  const nextDoc: RecurringTaskDoc = {
    ...completedTask,
    id: occurrenceId,
    ownerId: completedTask.ownerId,
    assigneeId: completedTask.assigneeId,
    assignmentStatus: nextAssignmentStatus,
    assignedByUid: completedTask.assignedByUid ?? null,
    recurrence: anchoredRule,
    recurrenceSeriesId: seriesId,
    status: 'todo',
    scheduledDate: nextDate,
    subtasks,
    reminders,
    actualBandwidthPct: null,
    completedAt: null,
    clearedFromTodayAt: null,
    googleCalendarEventId: null,
    googleCalendarSyncedAt: null,
    updatedByUid: 'system',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { occurrenceId, seriesId, nextDoc };
}

/**
 * Pure verification predicate for `done -> todo` reopen cleanup (M2).
 * Ensures the deterministic occurrence ID belongs to the exact same household,
 * owner, and recurrence series, and has not been completed or edited since spawn.
 */
export function canSafelyDeleteSpawnedOccurrence(
  reopenedTask: Pick<RecurringTaskDoc, 'householdId' | 'ownerId'>,
  spawned: Partial<RecurringTaskDoc> | undefined,
  expectedSeriesId: string
): boolean {
  if (!spawned) return false;
  if (spawned.householdId !== reopenedTask.householdId) return false;
  if (spawned.ownerId !== reopenedTask.ownerId) return false;
  if (spawned.recurrenceSeriesId !== expectedSeriesId) return false;
  if (spawned.status !== 'todo') return false;
  if (!spawned.createdAt || spawned.createdAt !== spawned.updatedAt) return false;
  return true;
}

/**
 * N2 Option A: Server-side recurring task spawning & reopen cleanup.
 * - On `todo -> done`: atomically creates the deterministic next occurrence preserving
 *   the original `ownerId` and `'accepted'` status (no multi-device spawn races).
 * - On `done -> todo`: deletes the untouched spawned occurrence if it has not been edited.
 */
export const onTaskWrittenRecurringSpawn = onDocumentWritten('tasks/{taskId}', async (event) => {
  const beforeSnap = event.data?.before;
  const afterSnap = event.data?.after;
  if (!beforeSnap?.exists || !afterSnap?.exists) return;

  const before: RecurringTaskDoc = { ...(beforeSnap.data() as RecurringTaskDoc), id: beforeSnap.id };
  const after: RecurringTaskDoc = { ...(afterSnap.data() as RecurringTaskDoc), id: afterSnap.id };
  if (!after.recurrence) return;

  const db = admin.firestore();

  const resolveUserTimezone = async (uid: string | undefined): Promise<string> => {
    if (!uid) return 'UTC';
    const snap = await db.collection('users').doc(uid).get().catch(() => null);
    const data = snap?.data();
    return (
      (typeof data?.timezone === 'string' && data.timezone.trim()) ||
      (typeof data?.morningBriefing?.timezone === 'string' && data.morningBriefing.timezone.trim()) ||
      'UTC'
    );
  };

  // Case 1: todo -> done: spawn next occurrence atomically
  if (before.status === 'todo' && after.status === 'done') {
    const tz = await resolveUserTimezone(after.assigneeId || after.ownerId);
    const completedMs = after.completedAt ? Date.parse(after.completedAt) : Date.now();
    const { dateStr: completedDateStr } = getLocalDateAndMinutes(
      new Date(Number.isNaN(completedMs) ? Date.now() : completedMs),
      tz
    );
    const nowIso = new Date().toISOString();
    const built = buildNextRecurringTaskDoc(after, completedDateStr, nowIso);
    if (!built) return;

    const nextRef = db.collection('tasks').doc(built.occurrenceId);
    await db.runTransaction(async (tx) => {
      const existingNext = await tx.get(nextRef);
      if (!existingNext.exists) {
        tx.create(nextRef, built.nextDoc);
      }
      if (!after.recurrenceSeriesId) {
        tx.update(afterSnap.ref, { recurrenceSeriesId: built.seriesId });
      }
    });
    return;
  }

  // Case 2: done -> todo: remove untouched spawned next occurrence
  if (before.status === 'done' && after.status === 'todo') {
    const tz = await resolveUserTimezone(after.assigneeId || after.ownerId);
    const completedMs = before.completedAt ? Date.parse(before.completedAt) : Date.now();
    const { dateStr: completedDateStr } = getLocalDateAndMinutes(
      new Date(Number.isNaN(completedMs) ? Date.now() : completedMs),
      tz
    );
    const seriesId = after.recurrenceSeriesId || after.id;
    const baseDateStr = after.scheduledDate || completedDateStr;
    const anchoredRule = withAnchorDay(after.recurrence, baseDateStr);
    const spawnedDate = getNextOccurrenceDate(after.scheduledDate, completedDateStr, anchoredRule);
    if (!spawnedDate) return;

    const spawnedId = buildRecurringOccurrenceId(seriesId, spawnedDate);
    if (spawnedId === after.id) return;

    const spawnedRef = db.collection('tasks').doc(spawnedId);
    await db.runTransaction(async (tx) => {
      const spawnedSnap = await tx.get(spawnedRef);
      if (!spawnedSnap.exists) return;
      const spawned = spawnedSnap.data() as RecurringTaskDoc;
      if (canSafelyDeleteSpawnedOccurrence(after, spawned, seriesId)) {
        tx.delete(spawnedRef);
      }
    });
  }
});

export interface UserTimezoneProfile {
  timezone?: string;
  morningBriefing?: { timezone?: string };
}

export interface ServerRolloverPlanItem {
  archivedTaskId: string;
  expectedScheduledDate: string;
  archivedPatch: {
    archived: true;
    recurrenceSeriesId: string;
    updatedByUid: 'system';
    updatedAt: string;
  };
  spawnedTask: RecurringTaskDoc | null;
}

/**
 * Resolves the IANA timezone for missed-recurrence rollover (D4):
 * assignee's timezone -> owner's timezone -> 'UTC'.
 */
export function resolveTaskRolloverTimezone(
  task: Pick<RecurringTaskDoc, 'assigneeId' | 'ownerId'>,
  usersById: Record<string, UserTimezoneProfile | undefined>
): string {
  const readTz = (uid: string | undefined): string => {
    if (!uid) return '';
    const u = usersById[uid];
    if (!u) return '';
    if (typeof u.timezone === 'string' && u.timezone.trim()) return u.timezone.trim();
    if (typeof u.morningBriefing?.timezone === 'string' && u.morningBriefing.timezone.trim()) {
      return u.morningBriefing.timezone.trim();
    }
    return '';
  };

  return readTz(task.assigneeId) || readTz(task.ownerId) || 'UTC';
}

function isSameRecurringSeries(a: RecurringTaskDoc, b: RecurringTaskDoc): boolean {
  if (a.householdId !== b.householdId) return false;
  if (a.recurrenceSeriesId && b.recurrenceSeriesId) {
    return a.recurrenceSeriesId === b.recurrenceSeriesId;
  }
  const aSeries = a.recurrenceSeriesId || a.id;
  const bSeries = b.recurrenceSeriesId || b.id;
  return aSeries === bSeries;
}

/**
 * Pure planner for server-only missed fixed-schedule recurrence rollover (D4).
 * Evaluates each task strictly in its assignee's local timezone (fallback: owner -> UTC),
 * archiving an occurrence as missed ONLY once `localTodayStr > scheduledDate` and the next
 * recurrence date has arrived (`firstNext <= localTodayStr`). Preserves original `ownerId`
 * and `assignmentStatus` (`accepted` stays `accepted`; never flips `ownerId`).
 */
export function planServerRecurringRollover(
  allTasks: RecurringTaskDoc[],
  usersById: Record<string, UserTimezoneProfile | undefined>,
  nowDate: Date
): ServerRolloverPlanItem[] {
  const nowIso = nowDate.toISOString();
  const plan: ServerRolloverPlanItem[] = [];
  const existingIds = new Set(allTasks.map((t) => t.id));

  for (const task of allTasks) {
    if (task.status !== 'todo' || task.archived || task.isSomeday) continue;
    if (task.assignmentStatus === 'pending' || task.assignmentStatus === 'declined') continue;
    if (!task.recurrence || task.recurrence.mode !== 'fixed') continue;
    if (!task.scheduledDate || typeof task.scheduledDate !== 'string') continue;

    const tz = resolveTaskRolloverTimezone(task, usersById);
    const { dateStr: todayStr } = getLocalDateAndMinutes(nowDate, tz);

    // Strictly greater than scheduledDate in the assignee's local timezone
    if (!(todayStr > task.scheduledDate)) continue;

    const anchoredRule = withAnchorDay(task.recurrence, task.scheduledDate);
    const firstNext = getNextOccurrenceDate(task.scheduledDate, todayStr, anchoredRule);
    if (!firstNext || firstNext > todayStr) {
      // Next recurrence date has not arrived yet — keep visible in Overdue until it recurs
      continue;
    }

    const seriesId = task.recurrenceSeriesId || task.id;
    let targetDate = firstNext;
    for (let step = 0; step < 400; step++) {
      const following = getNextOccurrenceDate(targetDate, todayStr, anchoredRule);
      if (!following || following <= targetDate || following > todayStr) break;
      targetDate = following;
    }

    const nextId = buildRecurringOccurrenceId(seriesId, targetDate);
    const alreadyHasCurrentOrFuture = allTasks.some(
      (other) =>
        other.id !== task.id &&
        !other.archived &&
        isSameRecurringSeries(other, task) &&
        typeof other.scheduledDate === 'string' &&
        other.scheduledDate >= targetDate
    );

    let spawnedTask: RecurringTaskDoc | null = null;
    if (!existingIds.has(nextId) && !alreadyHasCurrentOrFuture) {
      existingIds.add(nextId);
      const isSelfAssigned = task.ownerId === task.assigneeId;
      const nextAssignmentStatus: 'pending' | 'accepted' =
        isSelfAssigned || task.assignmentStatus === 'accepted' ? 'accepted' : 'pending';

      spawnedTask = {
        ...task,
        id: nextId,
        ownerId: task.ownerId,
        assigneeId: task.assigneeId,
        assignmentStatus: nextAssignmentStatus,
        assignedByUid: task.assignedByUid ?? null,
        status: 'todo',
        archived: false,
        scheduledDate: targetDate,
        actualBandwidthPct: null,
        completedAt: null,
        clearedFromTodayAt: null,
        googleCalendarEventId: null,
        googleCalendarSyncedAt: null,
        recurrence: anchoredRule,
        recurrenceSeriesId: seriesId,
        subtasks: Array.isArray(task.subtasks)
          ? task.subtasks.map((st) => ({ ...st, done: false }))
          : [],
        reminders: shiftRemindersForNextOccurrence(task.reminders, task.scheduledDate, targetDate),
        updatedByUid: 'system',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    plan.push({
      archivedTaskId: task.id,
      expectedScheduledDate: task.scheduledDate,
      archivedPatch: {
        archived: true,
        recurrenceSeriesId: seriesId,
        updatedByUid: 'system',
        updatedAt: nowIso,
      },
      spawnedTask,
    });
  }

  return plan;
}

/**
 * D4: Server-only scheduled missed-recurrence rollover (runs every 30 minutes).
 * Replaces client-side live-mode rollover so multi-device/multi-member clients never race
 * on deterministic occurrence IDs or flip ownerId/assignmentStatus.
 */
export const rolloverExpiredRecurringTasksServer = onSchedule(
  { schedule: 'every 30 minutes', timeoutSeconds: 120 },
  async () => {
    const db = admin.firestore();
    const openTasksSnap = await db.collection('tasks').where('status', '==', 'todo').get();
    if (openTasksSnap.empty) return;

    const recurringTasks: RecurringTaskDoc[] = [];
    const uidsToFetch = new Set<string>();

    for (const docSnap of openTasksSnap.docs) {
      const data = docSnap.data() as RecurringTaskDoc;
      if (!data.recurrence || data.recurrence.mode !== 'fixed' || data.archived) continue;
      recurringTasks.push({ ...data, id: docSnap.id });
      if (data.assigneeId) uidsToFetch.add(data.assigneeId);
      if (data.ownerId) uidsToFetch.add(data.ownerId);
    }

    if (recurringTasks.length === 0) return;

    const usersById: Record<string, UserTimezoneProfile | undefined> = {};
    const uidList = Array.from(uidsToFetch);
    const CHUNK = 100;
    for (let i = 0; i < uidList.length; i += CHUNK) {
      const refs = uidList.slice(i, i + CHUNK).map((uid) => db.collection('users').doc(uid));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          usersById[snap.id] = snap.data() as UserTimezoneProfile;
        }
      }
    }

    const plan = planServerRecurringRollover(recurringTasks, usersById, new Date());
    for (const item of plan) {
      try {
        const archivedRef = db.collection('tasks').doc(item.archivedTaskId);
        const nextRef = item.spawnedTask ? db.collection('tasks').doc(item.spawnedTask.id) : null;

        await db.runTransaction(async (tx) => {
          const archivedSnap = await tx.get(archivedRef);
          if (!archivedSnap.exists) return;
          const current = archivedSnap.data() as RecurringTaskDoc;
          if (
            current.status !== 'todo' ||
            current.archived ||
            current.isSomeday ||
            !current.recurrence ||
            current.recurrence.mode !== 'fixed' ||
            current.scheduledDate !== item.expectedScheduledDate
          ) {
            return;
          }

          const existingNextSnap = nextRef ? await tx.get(nextRef) : null;
          tx.update(archivedRef, item.archivedPatch);
          if (nextRef && item.spawnedTask && existingNextSnap && !existingNextSnap.exists) {
            tx.create(nextRef, item.spawnedTask);
          }
        });
      } catch (err) {
        console.error(`Failed rolling over recurring task ${item.archivedTaskId}:`, err);
      }
    }
  }
);
