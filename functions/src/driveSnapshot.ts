import { getLocalDateAndMinutes, shiftDateString } from './helpers';

export const DRIVE_SNAPSHOT_FILENAME = 'Bandwidth Snapshot.txt';
export const DRIVE_DEBOUNCE_DELAY_MS = 15 * 60 * 1000;
export const DRIVE_MAX_DEBOUNCE_WAIT_MS = 30 * 60 * 1000;
export const DRIVE_DIRTY_WRITE_THROTTLE_MS = 60 * 1000;
export const DRIVE_SNAPSHOT_MAX_BYTES = 500_000;

export type ComplexityLevel = 'low' | 'medium' | 'high' | 'draining';

export interface DriveSyncOptions {
  includeNotes: boolean;
  includePrivate: boolean;
  autoSyncEnabled: boolean;
}

export interface DriveBandwidthSettings {
  metricName?: string;
  dailyActiveHours?: number;
  weekdayCapacity?: number[];
  includeCalendarEvents?: boolean;
  defaultCalendarComplexity?: ComplexityLevel;
  warningThresholdPct?: number;
  complexityMultipliers?: Partial<Record<ComplexityLevel, number>>;
}

export interface DriveUserDoc {
  uid?: string;
  displayName?: string;
  email?: string;
  householdId?: string;
  timezone?: string;
  bandwidth?: DriveBandwidthSettings;
}

export interface DriveSubtaskDoc {
  id?: string;
  title?: string;
  done?: boolean;
}

export interface DriveAttachmentDoc {
  name?: string;
  mimeType?: string;
  kind?: string;
  dataUrl?: string;
}

export interface DriveTaskDoc {
  id: string;
  householdId?: string;
  listId?: string;
  isPrivate?: boolean;
  ownerId?: string;
  assigneeId?: string;
  assignmentStatus?: 'accepted' | 'pending' | 'declined' | string;
  title?: string;
  notes?: string;
  attachments?: DriveAttachmentDoc[];
  tagIds?: string[];
  subtasks?: DriveSubtaskDoc[];
  status?: 'todo' | 'done' | string;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  isSomeday?: boolean;
  durationMinutes?: number | null;
  complexity?: ComplexityLevel | null;
  priority?: 'none' | 'low' | 'medium' | 'high' | string;
  bandwidthOverridePct?: number | null;
  actualBandwidthPct?: number | null;
  completedAt?: string | null;
  archived?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DriveListDoc {
  id: string;
  householdId?: string;
  name?: string;
  isPrivate?: boolean;
  ownerId?: string;
  order?: number;
}

export interface DriveTagDoc {
  id: string;
  householdId?: string;
  name?: string;
}

export interface DriveNoteChecklistItemDoc {
  id?: string;
  text?: string;
  done?: boolean;
}

export interface DriveNoteCustomFieldDoc {
  id?: string;
  label?: string;
  type?: 'phone' | 'text' | 'secret' | 'url' | 'email' | 'address' | string;
  value?: string;
  masked?: boolean;
}

export interface DriveNoteDoc {
  id: string;
  householdId?: string;
  ownerId?: string;
  noteListId?: string | null;
  isPrivate?: boolean;
  pinned?: boolean;
  title?: string;
  content?: string;
  tagIds?: string[];
  checklist?: DriveNoteChecklistItemDoc[];
  attachments?: DriveAttachmentDoc[];
  customFields?: DriveNoteCustomFieldDoc[];
  createdAt?: string;
  updatedAt?: string;
}

export interface DriveNoteListDoc {
  id: string;
  householdId?: string;
  name?: string;
  isPrivate?: boolean;
  ownerId?: string;
  order?: number;
}

export interface DriveCalendarEventDoc {
  id: string;
  uid?: string;
  householdId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  durationMinutes?: number;
  title?: string;
  complexity?: ComplexityLevel;
  excludeFromBandwidth?: boolean;
  calendarName?: string;
  isAppManagedTask?: boolean;
}

export interface DriveDailyOverrideDoc {
  id?: string;
  uid?: string;
  householdId?: string;
  date?: string;
  capacityPct?: number;
  label?: string;
}

export interface DriveDirtyScheduleResult {
  shouldWrite: boolean;
  dirty?: true;
  firstDirtyAt?: number;
  lastDirtyAt?: number;
  nextSyncAt?: number;
}

const DEFAULT_BANDWIDTH_PCT = 10;
const DEFAULT_COMPLEXITY_MULTIPLIERS: Record<ComplexityLevel, number> = {
  low: 0.75,
  medium: 1.0,
  high: 1.5,
  draining: 2.0,
};
const DEFAULT_WEEKDAY_CAPACITY = [70, 100, 100, 100, 100, 90, 70];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PRIORITY_RANK: Record<string, number> = { high: 3, medium: 2, low: 1, none: 0 };

/**
 * Computes debounced next-sync scheduling for a Drive-connected user.
 * - Throttles redundant writes within 60 seconds when already dirty.
 * - Debounces 15 minutes from the latest edit, capped at 30 minutes from the first edit.
 */
export function computeDriveDirtySchedule(params: {
  nowMs: number;
  existingDirty?: boolean;
  existingFirstDirtyAt?: number | null;
  existingLastDirtyAt?: number | null;
}): DriveDirtyScheduleResult {
  const { nowMs, existingDirty, existingFirstDirtyAt, existingLastDirtyAt } = params;
  if (
    existingDirty &&
    typeof existingLastDirtyAt === 'number' &&
    nowMs - existingLastDirtyAt < DRIVE_DIRTY_WRITE_THROTTLE_MS
  ) {
    return { shouldWrite: false };
  }
  const firstDirtyAt =
    existingDirty && typeof existingFirstDirtyAt === 'number' ? existingFirstDirtyAt : nowMs;
  const nextSyncAt = Math.min(
    nowMs + DRIVE_DEBOUNCE_DELAY_MS,
    firstDirtyAt + DRIVE_MAX_DEBOUNCE_WAIT_MS
  );
  return {
    shouldWrite: true,
    dirty: true,
    firstDirtyAt,
    lastDirtyAt: nowMs,
    nextSyncAt,
  };
}

/**
 * Computes the approximate epoch ms of the user's next local midnight + 10 minutes
 * so Today's Bandwidth & Today's Tasks roll over automatically each morning.
 */
export function computeNextLocalMidnightMs(now: Date, timeZone: string): number {
  const { minutes } = getLocalDateAndMinutes(now, timeZone);
  const minutesUntilMidnight = 24 * 60 - minutes;
  const targetOffsetMs = (minutesUntilMidnight + 10) * 60 * 1000;
  const minOffsetMs = 15 * 60 * 1000;
  const maxOffsetMs = 25 * 60 * 60 * 1000;
  const clamped = Math.max(minOffsetMs, Math.min(maxOffsetMs, targetOffsetMs));
  return now.getTime() + clamped;
}

/**
 * Because Google Calendar and Google Drive share the same OAuth client ID,
 * revoking a token with Google's /revoke endpoint invalidates ALL tokens for that
 * client. Only call /revoke when the sibling Google integration is not connected.
 */
export function shouldRevokeGoogleOAuthToken(hasSiblingGoogleIntegration: boolean): boolean {
  return !hasSiblingGoogleIntegration;
}

function getDayOfWeekFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return 0;
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

function resolveMultipliers(
  settings?: DriveBandwidthSettings
): Record<ComplexityLevel, number> {
  return {
    low: settings?.complexityMultipliers?.low ?? DEFAULT_COMPLEXITY_MULTIPLIERS.low,
    medium: settings?.complexityMultipliers?.medium ?? DEFAULT_COMPLEXITY_MULTIPLIERS.medium,
    high: settings?.complexityMultipliers?.high ?? DEFAULT_COMPLEXITY_MULTIPLIERS.high,
    draining: settings?.complexityMultipliers?.draining ?? DEFAULT_COMPLEXITY_MULTIPLIERS.draining,
  };
}

function calculateDefaultBandwidth(
  durationMinutes: number | null | undefined,
  complexity: ComplexityLevel | null | undefined,
  settings?: DriveBandwidthSettings
): number {
  const hasDuration = typeof durationMinutes === 'number' && durationMinutes > 0;
  const hasComplexity = complexity !== null && complexity !== undefined;
  if (!hasDuration && !hasComplexity) {
    return DEFAULT_BANDWIDTH_PCT;
  }
  const multipliers = resolveMultipliers(settings);
  const multiplier = hasComplexity && multipliers[complexity] ? multipliers[complexity] : multipliers.medium;
  const activeMinutes = Math.max(60, (settings?.dailyActiveHours || 8) * 60);
  if (hasDuration) {
    return Math.max(1, Math.round((durationMinutes / activeMinutes) * 100 * multiplier));
  }
  return Math.max(1, Math.round(DEFAULT_BANDWIDTH_PCT * multiplier));
}

function getEffectiveTaskBandwidth(
  task: DriveTaskDoc,
  settings?: DriveBandwidthSettings
): number {
  if (typeof task.bandwidthOverridePct === 'number' && task.bandwidthOverridePct >= 0) {
    return Math.round(task.bandwidthOverridePct);
  }
  return calculateDefaultBandwidth(task.durationMinutes, task.complexity, settings);
}

function getCompletedTaskBandwidth(
  task: DriveTaskDoc,
  settings?: DriveBandwidthSettings
): number {
  if (typeof task.actualBandwidthPct === 'number' && task.actualBandwidthPct >= 0) {
    return Math.round(task.actualBandwidthPct);
  }
  return getEffectiveTaskBandwidth(task, settings);
}

function isActionableTask(task: DriveTaskDoc): boolean {
  return !task.archived && task.assignmentStatus !== 'pending' && task.assignmentStatus !== 'declined';
}

export interface SnapshotBandwidthSummary {
  metricName: string;
  capacityPct: number;
  overrideLabel: string | null;
  usedPct: number;
  expectedTasksPct: number;
  calendarEventsPct: number;
  totalExpectedPct: number;
  remainingHeadroomPct: number;
  overflowPct: number;
  utilizationPct: number;
  status: 'Calm' | 'Near Limit' | 'Overloaded';
  completedCount: number;
  todoCount: number;
  includedCalendarEventCount: number;
}

export function computePersonalBandwidthSummary(params: {
  uid: string;
  dateStr: string;
  tasks: DriveTaskDoc[];
  calendarEvents: DriveCalendarEventDoc[];
  dailyOverrides: DriveDailyOverrideDoc[];
  settings?: DriveBandwidthSettings;
}): SnapshotBandwidthSummary {
  const { uid, dateStr, tasks, calendarEvents, dailyOverrides, settings } = params;
  const metricName = (settings?.metricName || 'Bandwidth').trim() || 'Bandwidth';
  const override = dailyOverrides.find((o) => o.uid === uid && o.date === dateStr);
  const weekdayCap =
    Array.isArray(settings?.weekdayCapacity) && settings!.weekdayCapacity.length === 7
      ? settings!.weekdayCapacity
      : DEFAULT_WEEKDAY_CAPACITY;
  const dayOfWeek = getDayOfWeekFromYmd(dateStr);
  const capacityPct =
    override && typeof override.capacityPct === 'number' && override.capacityPct > 0
      ? Math.round(override.capacityPct)
      : weekdayCap[dayOfWeek] ?? 100;

  let usedPct = 0;
  let expectedTasksPct = 0;
  let completedCount = 0;
  let todoCount = 0;

  for (const task of tasks) {
    if (task.isSomeday) continue;
    if (task.assigneeId !== uid || task.scheduledDate !== dateStr) continue;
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
  const includeCal = settings?.includeCalendarEvents !== false;
  if (includeCal) {
    const defaultComplexity = settings?.defaultCalendarComplexity || 'medium';
    for (const ev of calendarEvents) {
      if (ev.uid !== uid || ev.date !== dateStr || ev.excludeFromBandwidth || ev.isAppManagedTask) {
        continue;
      }
      calendarEventsPct += calculateDefaultBandwidth(
        ev.durationMinutes,
        ev.complexity ?? defaultComplexity,
        settings
      );
      includedCalendarEventCount += 1;
    }
  }

  const totalExpectedPct = usedPct + expectedTasksPct + calendarEventsPct;
  const remainingHeadroomPct = Math.max(0, capacityPct - totalExpectedPct);
  const overflowPct = Math.max(0, totalExpectedPct - capacityPct);
  const utilizationPct = capacityPct > 0 ? Math.round((totalExpectedPct / capacityPct) * 100) : 0;
  const warningThreshold = settings?.warningThresholdPct || 85;

  let status: 'Calm' | 'Near Limit' | 'Overloaded' = 'Calm';
  if (totalExpectedPct > capacityPct) {
    status = 'Overloaded';
  } else if (utilizationPct >= warningThreshold) {
    status = 'Near Limit';
  }

  return {
    metricName,
    capacityPct,
    overrideLabel: override?.label ? String(override.label).trim() : null,
    usedPct,
    expectedTasksPct,
    calendarEventsPct,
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

function cleanSingleLine(text: unknown, maxLen = 280): string {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

function formatAttachmentNames(attachments?: DriveAttachmentDoc[]): string | null {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const names = attachments
    .map((a) => cleanSingleLine(a?.name || 'Attachment', 80))
    .filter(Boolean);
  if (names.length === 0) return null;
  return `[Attachments: ${names.join(', ')}]`;
}

function formatTaskLine(
  task: DriveTaskDoc,
  listMap: Map<string, string>,
  tagMap: Map<string, string>,
  settings?: DriveBandwidthSettings,
  includeDate = true
): string[] {
  const check = task.status === 'done' ? '[x]' : '[ ]';
  const title = cleanSingleLine(task.title || 'Untitled Task', 200);
  const meta: string[] = [];

  const listName = task.listId ? listMap.get(task.listId) : undefined;
  if (listName) meta.push(`List: ${listName}`);

  if (includeDate && task.scheduledDate) {
    meta.push(
      task.scheduledTime ? `Due: ${task.scheduledDate} ${task.scheduledTime}` : `Due: ${task.scheduledDate}`
    );
  } else if (!includeDate && task.scheduledTime) {
    meta.push(`Time: ${task.scheduledTime}`);
  }

  if (task.priority && task.priority !== 'none') {
    meta.push(`Priority: ${task.priority}`);
  }
  if (typeof task.durationMinutes === 'number' && task.durationMinutes > 0) {
    meta.push(`${task.durationMinutes}m`);
  }
  if (task.complexity) {
    meta.push(`Complexity: ${task.complexity}`);
  }
  const bwPct =
    task.status === 'done'
      ? getCompletedTaskBandwidth(task, settings)
      : getEffectiveTaskBandwidth(task, settings);
  meta.push(`${bwPct}%`);

  if (task.isPrivate) {
    meta.push('Private');
  }

  const tagNames = Array.isArray(task.tagIds)
    ? task.tagIds.map((id) => tagMap.get(id)).filter((n): n is string => Boolean(n))
    : [];
  if (tagNames.length > 0) {
    meta.push(`Tags: ${tagNames.map((n) => `#${n}`).join(', ')}`);
  }

  const lines: string[] = [`- ${check} **${title}** (${meta.join(' | ')})`];

  const notesText = String(task.notes || '').trim();
  if (notesText) {
    lines.push(`  - Notes: ${cleanSingleLine(notesText, 400)}`);
  }

  if (Array.isArray(task.subtasks) && task.subtasks.length > 0) {
    for (const sub of task.subtasks.slice(0, 25)) {
      const subMark = sub?.done ? '[x]' : '[ ]';
      const subTitle = cleanSingleLine(sub?.title || '', 160);
      if (subTitle) {
        lines.push(`  - ${subMark} ${subTitle}`);
      }
    }
  }

  const attSummary = formatAttachmentNames(task.attachments);
  if (attSummary) {
    lines.push(`  - ${attSummary}`);
  }

  return lines;
}

function sortTasksForSnapshot(a: DriveTaskDoc, b: DriveTaskDoc): number {
  const dateA = a.scheduledDate || '9999-99-99';
  const dateB = b.scheduledDate || '9999-99-99';
  if (dateA !== dateB) return dateA.localeCompare(dateB);
  const timeA = a.scheduledTime || '99:99';
  const timeB = b.scheduledTime || '99:99';
  if (timeA !== timeB) return timeA.localeCompare(timeB);
  const prioDiff = (PRIORITY_RANK[b.priority || 'none'] || 0) - (PRIORITY_RANK[a.priority || 'none'] || 0);
  if (prioDiff !== 0) return prioDiff;
  return String(a.title || '').localeCompare(String(b.title || ''));
}

export function buildDriveSnapshotMarkdown(params: {
  uid: string;
  user: DriveUserDoc;
  householdName: string;
  todayStr: string;
  nowIso: string;
  timeZone: string;
  tasks: DriveTaskDoc[];
  lists: DriveListDoc[];
  tags: DriveTagDoc[];
  notes: DriveNoteDoc[];
  noteLists: DriveNoteListDoc[];
  calendarEvents: DriveCalendarEventDoc[];
  dailyOverrides: DriveDailyOverrideDoc[];
  options: { includeNotes: boolean; includePrivate: boolean };
}): string {
  const {
    uid,
    user,
    householdName,
    todayStr,
    nowIso,
    timeZone,
    tasks,
    lists,
    tags,
    notes,
    noteLists,
    calendarEvents,
    dailyOverrides,
    options,
  } = params;

  const householdId = String(user.householdId || '').trim();
  const bwSettings = user.bandwidth;
  const metricName = (bwSettings?.metricName || 'Bandwidth').trim() || 'Bandwidth';
  const dayName = DAY_NAMES[getDayOfWeekFromYmd(todayStr)] || '';

  // Strict privacy & household filtering for tasks:
  // - Never include items from another household
  // - Never include another member's private items (even if includePrivate === true)
  // - When includePrivate === false, exclude all private items (including own)
  const visibleTasks = tasks.filter((t) => {
    if (householdId && t.householdId && t.householdId !== householdId) return false;
    if (t.isPrivate) {
      if (!options.includePrivate) return false;
      return t.ownerId === uid;
    }
    return true;
  });

  // Strict personal-only Bandwidth calculation (uses uid's own tasks/events/overrides only;
  // includes uid's private tasks in Bandwidth math just like the app's personal bar, without
  // leaking private task titles when includePrivate === false).
  const myTasksForBandwidth = tasks.filter((t) => {
    if (householdId && t.householdId && t.householdId !== householdId) return false;
    if (t.isPrivate && t.ownerId !== uid) return false;
    return t.assigneeId === uid;
  });
  const myCalendarEvents = calendarEvents.filter((ev) => ev.uid === uid);
  const myOverrides = dailyOverrides.filter((o) => o.uid === uid);

  const bw = computePersonalBandwidthSummary({
    uid,
    dateStr: todayStr,
    tasks: myTasksForBandwidth,
    calendarEvents: myCalendarEvents,
    dailyOverrides: myOverrides,
    settings: bwSettings,
  });

  const listMap = new Map<string, string>();
  for (const l of lists) {
    if (l.isPrivate && l.ownerId !== uid) continue;
    if (l.isPrivate && !options.includePrivate) continue;
    listMap.set(l.id, cleanSingleLine(l.name || 'Untitled List', 80));
  }

  const tagMap = new Map<string, string>();
  for (const tag of tags) {
    tagMap.set(tag.id, cleanSingleLine(tag.name || tag.id, 60));
  }

  const tomorrowStr = shiftDateString(todayStr, 1);
  const plus7Str = shiftDateString(todayStr, 7);
  const minus7Str = shiftDateString(todayStr, -7);

  const myVisibleTasks = visibleTasks.filter(
    (t) => t.assigneeId === uid || t.ownerId === uid || !t.assigneeId
  );

  const overdueTasks = myVisibleTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        !t.isSomeday &&
        isActionableTask(t) &&
        typeof t.scheduledDate === 'string' &&
        t.scheduledDate < todayStr
    )
    .sort(sortTasksForSnapshot);

  const todayOpenTasks = myVisibleTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        !t.isSomeday &&
        isActionableTask(t) &&
        t.scheduledDate === todayStr
    )
    .sort(sortTasksForSnapshot);

  const todayDoneTasks = myVisibleTasks
    .filter(
      (t) =>
        t.status === 'done' &&
        !t.isSomeday &&
        isActionableTask(t) &&
        t.scheduledDate === todayStr
    )
    .sort(sortTasksForSnapshot);

  const upcomingTasks = myVisibleTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        !t.isSomeday &&
        isActionableTask(t) &&
        typeof t.scheduledDate === 'string' &&
        t.scheduledDate >= tomorrowStr &&
        t.scheduledDate <= plus7Str
    )
    .sort(sortTasksForSnapshot);

  const pendingOrDeclinedTasks = visibleTasks
    .filter(
      (t) =>
        !t.archived &&
        ((t.assignmentStatus === 'pending' && t.assigneeId === uid) ||
          (t.assignmentStatus === 'declined' && t.ownerId === uid))
    )
    .sort(sortTasksForSnapshot);

  const otherOpenTasks = myVisibleTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        !t.isSomeday &&
        isActionableTask(t) &&
        (!t.scheduledDate || t.scheduledDate > plus7Str)
    )
    .sort(sortTasksForSnapshot);

  const somedayTasks = myVisibleTasks
    .filter((t) => t.status === 'todo' && t.isSomeday && isActionableTask(t))
    .sort(sortTasksForSnapshot);

  const recentlyCompletedTasks = myVisibleTasks
    .filter((t) => {
      if (t.status !== 'done' || !isActionableTask(t)) return false;
      if (t.scheduledDate === todayStr) return false;
      const doneDate =
        (typeof t.completedAt === 'string' && t.completedAt.slice(0, 10)) ||
        t.scheduledDate ||
        '';
      return doneDate >= minus7Str && doneDate <= todayStr;
    })
    .sort((a, b) => String(b.completedAt || b.scheduledDate || '').localeCompare(String(a.completedAt || a.scheduledDate || '')));

  const lines: string[] = [];
  lines.push(`# ${metricName} Snapshot`);
  lines.push('');
  lines.push(`- **User:** ${cleanSingleLine(user.displayName || user.email || 'Bandwidth User', 100)}`);
  lines.push(`- **Workspace:** ${cleanSingleLine(householdName || 'Personal Workspace', 100)}`);
  lines.push(`- **Local Date:** ${todayStr}${dayName ? ` (${dayName})` : ''}`);
  lines.push(`- **Timezone:** ${timeZone}`);
  lines.push(`- **Last Synced (UTC):** ${nowIso}`);
  lines.push(
    `- **Scope:** Notes ${options.includeNotes ? 'Included' : 'Excluded'} | Private items ${
      options.includePrivate ? 'Included (yours only)' : 'Excluded'
    } | Secret/masked fields: Always redacted`
  );
  lines.push('');

  // Section 1: Today's Personal Bandwidth
  lines.push(`## Today's ${metricName}`);
  lines.push(
    `- **Daily Capacity:** ${bw.capacityPct}%${bw.overrideLabel ? ` (${bw.overrideLabel})` : ''}`
  );
  lines.push(`- **Status:** ${bw.status} (${bw.utilizationPct}% of daily capacity planned)`);
  lines.push(`- **Completed:** ${bw.usedPct}% (${bw.completedCount} tasks)`);
  lines.push(`- **Open Tasks Today:** ${bw.expectedTasksPct}% (${bw.todoCount} tasks)`);
  lines.push(
    `- **Calendar Events Today:** ${bw.calendarEventsPct}% (${bw.includedCalendarEventCount} included events)`
  );
  lines.push(`- **Total Planned:** ${bw.totalExpectedPct}%`);
  if (bw.overflowPct > 0) {
    lines.push(`- **Overload:** +${bw.overflowPct}% over daily cap`);
  } else {
    lines.push(`- **Remaining Headroom:** ${bw.remainingHeadroomPct}%`);
  }
  lines.push('');

  // Section 2: Today's Calendar Events
  const todayEvents = myCalendarEvents
    .filter((ev) => ev.date === todayStr && !ev.isAppManagedTask)
    .sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || '')));
  lines.push(`## Today's Calendar Events (${todayEvents.length})`);
  if (todayEvents.length === 0) {
    lines.push('_No calendar events scheduled today._');
  } else {
    for (const ev of todayEvents) {
      const range = ev.startTime && ev.endTime ? `${ev.startTime}–${ev.endTime}` : ev.startTime || 'All day';
      const calLabel = ev.calendarName ? ` (${cleanSingleLine(ev.calendarName, 60)})` : '';
      const excl = ev.excludeFromBandwidth ? ' [excluded from capacity]' : '';
      lines.push(`- **${range}** — ${cleanSingleLine(ev.title || 'Event', 180)}${calLabel}${excl}`);
    }
  }
  lines.push('');

  // Section 3: Overdue Tasks
  lines.push(`## Overdue Tasks (${overdueTasks.length})`);
  if (overdueTasks.length === 0) {
    lines.push('_No overdue tasks._');
  } else {
    for (const t of overdueTasks) {
      lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, true));
    }
  }
  lines.push('');

  // Section 4: Today's Tasks
  lines.push(`## Today's Tasks (${todayOpenTasks.length} open, ${todayDoneTasks.length} completed)`);
  if (todayOpenTasks.length === 0 && todayDoneTasks.length === 0) {
    lines.push('_No tasks scheduled for today._');
  } else {
    for (const t of todayOpenTasks) {
      lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, false));
    }
    if (todayDoneTasks.length > 0) {
      lines.push('');
      lines.push('### Completed Today');
      for (const t of todayDoneTasks) {
        lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, false));
      }
    }
  }
  lines.push('');

  // Section 5: Upcoming (Next 7 Days)
  const upcomingEvents = myCalendarEvents
    .filter(
      (ev) =>
        typeof ev.date === 'string' &&
        ev.date >= tomorrowStr &&
        ev.date <= plus7Str &&
        !ev.isAppManagedTask
    )
    .sort((a, b) => `${a.date} ${a.startTime || ''}`.localeCompare(`${b.date} ${b.startTime || ''}`));

  lines.push(`## Upcoming (Next 7 Days: ${tomorrowStr} to ${plus7Str})`);
  if (upcomingTasks.length === 0 && upcomingEvents.length === 0) {
    lines.push('_Nothing scheduled in the next 7 days._');
  } else {
    const dates = Array.from(
      new Set([
        ...upcomingTasks.map((t) => t.scheduledDate!).filter(Boolean),
        ...upcomingEvents.map((e) => e.date!).filter(Boolean),
      ])
    ).sort();
    for (const d of dates) {
      const dName = DAY_NAMES[getDayOfWeekFromYmd(d)] || '';
      lines.push(`### ${d}${dName ? ` (${dName})` : ''}`);
      for (const ev of upcomingEvents.filter((e) => e.date === d)) {
        const range = ev.startTime && ev.endTime ? `${ev.startTime}–${ev.endTime}` : ev.startTime || 'All day';
        lines.push(`- [Calendar] **${range}** — ${cleanSingleLine(ev.title || 'Event', 180)}`);
      }
      for (const t of upcomingTasks.filter((task) => task.scheduledDate === d)) {
        lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, false));
      }
    }
  }
  lines.push('');

  // Section 6: Pending / Declined Assignments
  if (pendingOrDeclinedTasks.length > 0) {
    lines.push(`## Pending & Declined Assignments (${pendingOrDeclinedTasks.length})`);
    for (const t of pendingOrDeclinedTasks) {
      const badge = t.assignmentStatus === 'pending' ? 'Pending Acceptance' : 'Declined';
      lines.push(`- [${badge}] **${cleanSingleLine(t.title || 'Untitled Task', 200)}**`);
    }
    lines.push('');
  }

  // Section 7: Other Open Tasks (By List)
  if (otherOpenTasks.length > 0) {
    lines.push(`## Other Open Tasks (${otherOpenTasks.length})`);
    const byList = new Map<string, DriveTaskDoc[]>();
    for (const t of otherOpenTasks) {
      const lName = (t.listId && listMap.get(t.listId)) || 'General';
      const arr = byList.get(lName) || [];
      arr.push(t);
      byList.set(lName, arr);
    }
    for (const [lName, listTasks] of Array.from(byList.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )) {
      lines.push(`### ${lName}`);
      for (const t of listTasks) {
        lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, true));
      }
    }
    lines.push('');
  }

  // Section 8: Someday
  if (somedayTasks.length > 0) {
    lines.push(`## Someday (${somedayTasks.length})`);
    for (const t of somedayTasks) {
      lines.push(...formatTaskLine(t, listMap, tagMap, bwSettings, false));
    }
    lines.push('');
  }

  // Section 9: Recently Completed (Last 7 Days)
  if (recentlyCompletedTasks.length > 0) {
    lines.push(`## Recently Completed (Last 7 Days: ${recentlyCompletedTasks.length})`);
    for (const t of recentlyCompletedTasks.slice(0, 40)) {
      const doneDate =
        (typeof t.completedAt === 'string' && t.completedAt.slice(0, 10)) ||
        t.scheduledDate ||
        '';
      lines.push(`- [x] **${cleanSingleLine(t.title || 'Untitled Task', 180)}** (${doneDate})`);
    }
    lines.push('');
  }

  // Section 10: Notes (optional)
  if (options.includeNotes) {
    const visibleNotes = notes.filter((n) => {
      if (householdId && n.householdId && n.householdId !== householdId) return false;
      if (n.isPrivate) {
        if (!options.includePrivate) return false;
        return n.ownerId === uid;
      }
      return true;
    });

    const noteListMap = new Map<string, string>();
    for (const nl of noteLists) {
      if (nl.isPrivate && nl.ownerId !== uid) continue;
      if (nl.isPrivate && !options.includePrivate) continue;
      noteListMap.set(nl.id, cleanSingleLine(nl.name || 'Untitled Folder', 80));
    }

    lines.push(`## Notes (${visibleNotes.length})`);
    if (visibleNotes.length === 0) {
      lines.push('_No notes available._');
    } else {
      const sortedNotes = [...visibleNotes].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      });

      const byFolder = new Map<string, DriveNoteDoc[]>();
      for (const n of sortedNotes) {
        const folderName = (n.noteListId && noteListMap.get(n.noteListId)) || 'General Notes';
        const arr = byFolder.get(folderName) || [];
        arr.push(n);
        byFolder.set(folderName, arr);
      }

      for (const [folderName, folderNotes] of Array.from(byFolder.entries()).sort((a, b) =>
        a[0].localeCompare(b[0])
      )) {
        lines.push(`### ${folderName}`);
        for (const n of folderNotes) {
          const pinPrefix = n.pinned ? '[Pinned] ' : '';
          const privSuffix = n.isPrivate ? ' (Private)' : '';
          lines.push(`#### ${pinPrefix}${cleanSingleLine(n.title || 'Untitled Note', 180)}${privSuffix}`);

          const noteTags = Array.isArray(n.tagIds)
            ? n.tagIds.map((id) => tagMap.get(id)).filter((name): name is string => Boolean(name))
            : [];
          if (noteTags.length > 0) {
            lines.push(`Tags: ${noteTags.map((t) => `#${t}`).join(', ')}`);
          }

          const body = String(n.content || '').trim();
          if (body) {
            lines.push(body);
          }

          if (Array.isArray(n.checklist) && n.checklist.length > 0) {
            for (const item of n.checklist.slice(0, 100)) {
              const mark = item?.done ? '[x]' : '[ ]';
              const text = cleanSingleLine(item?.text || '', 200);
              if (text) {
                lines.push(`- ${mark} ${text}`);
              }
            }
          }

          if (Array.isArray(n.customFields) && n.customFields.length > 0) {
            for (const field of n.customFields) {
              const label = cleanSingleLine(field?.label || field?.type || 'Field', 60);
              const isSensitive = field?.type === 'secret' || field?.masked === true;
              const value = isSensitive
                ? '[REDACTED]'
                : cleanSingleLine(field?.value || '', 200);
              lines.push(`- ${label}: ${value}`);
            }
          }

          const attSummary = formatAttachmentNames(n.attachments);
          if (attSummary) {
            lines.push(`- ${attSummary}`);
          }
          lines.push('');
        }
      }
    }
  }

  let output = `${lines.join('\n').trimEnd()}\n`;
  if (Buffer.byteLength(output, 'utf8') > DRIVE_SNAPSHOT_MAX_BYTES) {
    const suffix = '\n\n---\n[Snapshot truncated to stay within 500 KB limit.]\n';
    const maxBodyBytes = DRIVE_SNAPSHOT_MAX_BYTES - Buffer.byteLength(suffix, 'utf8');
    // Slice safely on a UTF-8 code-point boundary (drop incomplete trailing multi-byte sequence)
    const fullBuf = Buffer.from(output, 'utf8');
    let end = maxBodyBytes;
    if (end < fullBuf.length && (fullBuf[end] & 0xc0) === 0x80) {
      while (end > 0 && (fullBuf[end - 1] & 0xc0) === 0x80) {
        end -= 1;
      }
      if (end > 0) {
        end -= 1; // drop the leading byte of the split multi-byte character
      }
    }
    const buf = fullBuf.subarray(0, end);
    output = `${buf.toString('utf8').trimEnd()}${suffix}`;
  }

  return output;
}
