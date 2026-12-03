import { UserProfile } from '../types/models';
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

/**
 * Recursively strips `undefined` values because Cloud Firestore throws
 * "Unsupported field value: undefined" and aborts the write otherwise.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefined(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

export function loadDemoSnapshot(): HouseholdStateSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as HouseholdStateSnapshot;
      if (parsed && parsed.household && parsed.users && Array.isArray(parsed.tasks)) {
        return {
          ...parsed,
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
