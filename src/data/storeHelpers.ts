import { TaskReminder, UserProfile } from '../types/models';
import { DEFAULT_BANDWIDTH_SETTINGS } from '../lib/bandwidth';
import { DEFAULT_THEME_SETTINGS } from '../lib/theme';
import { createSeedData, deriveInitials, HouseholdStateSnapshot } from './seedData';

export const STORAGE_KEY = 'bandwidth_workspace_state_v2';
export const ACTIVE_USER_KEY = 'bandwidth_active_demo_uid_v2';

export const MEMBER_COLORS = ['#1a73e8', '#006a6a', '#6750a4', '#b3472a', '#1e6e3e'];
export const IMPORT_COLORS = ['#1a73e8', '#1e6e3e', '#b3472a', '#6750a4', '#006a6a', '#8d6000', '#9c3b65'];

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Recursively strips `undefined` values because Cloud Firestore throws
 * "Unsupported field value: undefined" and aborts the write otherwise.
 * Preserves Firestore FieldValue sentinels (arrayUnion, arrayRemove, deleteField).
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

export interface BuildChangedFieldsOptions {
  skipKeys?: ReadonlySet<string>;
  /**
   * Sentinel value emitted when a key was defined in `before` and cleared to `undefined` in `after`
   * (e.g. Firestore's `deleteField()`), so cleared optional fields are actually deleted server-side.
   */
  deletedValue?: unknown;
}

/**
 * Computes a minimal top-level field patch containing only fields whose value
 * changed between `before` and `after`, preventing concurrent edits or server-managed
 * metadata from being clobbered.
 */
export function buildChangedFieldsPatch<T extends object>(
  before: T,
  after: T,
  skipOrOptions?: ReadonlySet<string> | BuildChangedFieldsOptions
): Record<string, unknown> {
  const skipKeys =
    skipOrOptions instanceof Set
      ? skipOrOptions
      : (skipOrOptions as BuildChangedFieldsOptions | undefined)?.skipKeys ?? new Set<string>();
  const hasDeletedValue =
    !(skipOrOptions instanceof Set) &&
    skipOrOptions !== undefined &&
    'deletedValue' in skipOrOptions;
  const deletedValue = hasDeletedValue
    ? (skipOrOptions as BuildChangedFieldsOptions).deletedValue
    : undefined;

  const beforeRec = before as Record<string, unknown>;
  const afterRec = after as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(beforeRec), ...Object.keys(afterRec)]);
  for (const key of keys) {
    if (skipKeys.has(key)) continue;
    const prevVal = beforeRec[key];
    const nextVal = afterRec[key];
    if (prevVal === nextVal) continue;
    if (
      prevVal !== undefined &&
      nextVal !== undefined &&
      JSON.stringify(prevVal) === JSON.stringify(nextVal)
    ) {
      continue;
    }
    if (nextVal !== undefined) {
      patch[key] = nextVal;
    } else if (prevVal !== undefined && hasDeletedValue) {
      patch[key] = deletedValue;
    }
  }
  return patch;
}

/**
 * Preserves server-written `sent: true` flags on reminders when a client editor
 * saves back a snapshot that was opened before the reminder fired.
 */
export function mergeReminderSentState(
  existingReminders: TaskReminder[],
  incomingReminders: TaskReminder[]
): TaskReminder[] {
  const existingById = new Map(existingReminders.map((r) => [r.id, r]));
  return incomingReminders.map((rem) => {
    const prev = existingById.get(rem.id);
    if (
      prev &&
      prev.sent &&
      !rem.sent &&
      prev.triggerAt === rem.triggerAt &&
      prev.targetUid === rem.targetUid
    ) {
      return { ...rem, sent: true };
    }
    return rem;
  });
}

/**
 * Converts a nested settings patch into Firestore dot-notation paths so
 * updating one subfield (e.g. `morningBriefing.time`) never clobbers sibling
 * server-managed subfields (e.g. `morningBriefing.lastSentDate`).
 */
export function flattenNestedPatch(
  prefix: string,
  patch: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) {
      result[`${prefix}.${key}`] = value;
    }
  }
  return result;
}

export function loadDemoSnapshot(): HouseholdStateSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HouseholdStateSnapshot;
      if (parsed && parsed.household && parsed.users && Array.isArray(parsed.tasks)) {
        return {
          ...parsed,
          noteLists: Array.isArray(parsed.noteLists) ? parsed.noteLists : [],
          notes: Array.isArray(parsed.notes) ? parsed.notes : [],
        };
      }
    }
  } catch {
    // Fallback to fresh seed data
  }
  return createSeedData();
}

export function createEmptyLiveSnapshot(): HouseholdStateSnapshot {
  return {
    household: {
      id: '',
      name: 'My Workspace',
      inviteCode: '',
      memberUids: [],
      memberEmails: [],
      createdAt: '',
    },
    users: {},
    lists: [],
    noteLists: [],
    tags: [],
    tasks: [],
    notes: [],
    calendarEvents: [],
    dailyOverrides: [],
  };
}

export function createDefaultUserProfile(params: {
  uid: string;
  displayName: string;
  email: string;
  householdId: string;
  avatarColor?: string;
  photoURL?: string;
  shareTasksWithGroup?: boolean;
}): UserProfile {
  const color = params.avatarColor || '#1a73e8';
  return {
    uid: params.uid,
    displayName: params.displayName,
    email: params.email,
    initials: deriveInitials(params.displayName),
    avatarColor: color,
    ...(params.photoURL ? { photoURL: params.photoURL } : {}),
    householdId: params.householdId,
    shareTasksWithGroup: params.shareTasksWithGroup ?? false,
    theme: { ...DEFAULT_THEME_SETTINGS, seedColor: color },
    dashboard: {
      showCalendarEvents: true,
      showOverdueTray: true,
      showCompletedToday: true,
      showQuickAdd: true,
      autoOpenKeyboardOnNewTask: false,
    },
    bandwidth: { ...DEFAULT_BANDWIDTH_SETTINGS },
    notificationsEnabled: false,
    calendarSyncEnabled: false,
    calendarAutoSyncOnStart: false,
    gmailSyncEnabled: false,
  };
}
