import { Note, NoteList, Task, TaskList, UserProfile } from '../types/models';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';
import { normalizeTaskListDefaults } from './listDefaults';
import { DEFAULT_THEME_SETTINGS } from './theme';

/**
 * Runtime normalizers for Firestore documents so missing array or nested
 * settings fields on legacy / externally created records never crash rendering.
 */

export function normalizeTask(raw: Partial<Task> & { id?: string }, fallbackId = ''): Task {
  return {
    id: raw.id || fallbackId,
    householdId: raw.householdId || '',
    listId: raw.listId || 'list-household',
    isPrivate: Boolean(raw.isPrivate),
    ownerId: raw.ownerId || '',
    assigneeId: raw.assigneeId || raw.ownerId || '',
    sharedAssigneeIds: Array.isArray(raw.sharedAssigneeIds) ? raw.sharedAssigneeIds : undefined,
    assignmentStatus: raw.assignmentStatus ?? 'accepted',
    assignedByUid: raw.assignedByUid ?? null,
    declinedByUid: raw.declinedByUid ?? null,
    declineReason: raw.declineReason ?? null,
    watcherUids: Array.isArray(raw.watcherUids) ? raw.watcherUids : undefined,
    title: typeof raw.title === 'string' ? raw.title : 'Untitled Task',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    tagIds: Array.isArray(raw.tagIds) ? raw.tagIds : [],
    subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
    status: raw.status === 'done' ? 'done' : 'todo',
    scheduledDate: raw.scheduledDate ?? null,
    scheduledTime: raw.scheduledTime ?? null,
    isSomeday: Boolean(raw.isSomeday),
    durationMinutes: typeof raw.durationMinutes === 'number' ? raw.durationMinutes : null,
    complexity: raw.complexity ?? null,
    priority:
      raw.priority === 'low' || raw.priority === 'medium' || raw.priority === 'high'
        ? raw.priority
        : 'none',
    bandwidthOverridePct:
      typeof raw.bandwidthOverridePct === 'number' ? raw.bandwidthOverridePct : null,
    actualBandwidthPct:
      typeof raw.actualBandwidthPct === 'number' ? raw.actualBandwidthPct : null,
    recurrence: raw.recurrence ?? null,
    recurrenceSeriesId: raw.recurrenceSeriesId ?? null,
    reminders: Array.isArray(raw.reminders) ? raw.reminders : [],
    googleCalendarEventId: raw.googleCalendarEventId ?? null,
    googleCalendarSyncedAt: raw.googleCalendarSyncedAt ?? null,
    gmailSource: raw.gmailSource ?? null,
    completedAt: raw.completedAt ?? null,
    clearedFromTodayAt: raw.clearedFromTodayAt ?? null,
    archived: Boolean(raw.archived),
    updatedByUid: typeof raw.updatedByUid === 'string' && raw.updatedByUid ? raw.updatedByUid : null,
    createdAt: raw.createdAt || new Date(0).toISOString(),
    updatedAt: raw.updatedAt || new Date(0).toISOString(),
  };
}

export function normalizeTaskList(
  raw: Partial<TaskList> & { id?: string },
  fallbackId = ''
): TaskList {
  const defaults = normalizeTaskListDefaults(raw.defaults);
  return {
    id: raw.id || fallbackId,
    householdId: raw.householdId || '',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Untitled List',
    ...(typeof raw.description === 'string' && raw.description.trim()
      ? { description: raw.description }
      : {}),
    icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : 'checklist',
    color: typeof raw.color === 'string' && raw.color ? raw.color : '#1a73e8',
    isPrivate: Boolean(raw.isPrivate),
    ...(raw.isFavorite ? { isFavorite: true } : {}),
    ownerId: raw.ownerId || '',
    defaultSort: raw.defaultSort || 'bandwidth_desc',
    defaultGroup: raw.defaultGroup || 'none',
    order: typeof raw.order === 'number' ? raw.order : 0,
    ...(defaults ? { defaults } : {}),
  };
}

export function normalizeNoteList(
  raw: Partial<NoteList> & { id?: string },
  fallbackId = ''
): NoteList {
  return {
    id: raw.id || fallbackId,
    householdId: raw.householdId || '',
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Untitled Note List',
    ...(typeof raw.description === 'string' && raw.description.trim()
      ? { description: raw.description }
      : {}),
    icon: typeof raw.icon === 'string' && raw.icon ? raw.icon : 'folder',
    color: typeof raw.color === 'string' && raw.color ? raw.color : '#1a73e8',
    isPrivate: Boolean(raw.isPrivate),
    ...(raw.isFavorite ? { isFavorite: true } : {}),
    ownerId: raw.ownerId || '',
    order: typeof raw.order === 'number' ? raw.order : 0,
    createdAt: raw.createdAt || new Date(0).toISOString(),
    updatedAt: raw.updatedAt || new Date(0).toISOString(),
  };
}

export function normalizeNote(raw: Partial<Note> & { id?: string }, fallbackId = ''): Note {
  return {
    id: raw.id || fallbackId,
    householdId: raw.householdId || '',
    ownerId: raw.ownerId || '',
    noteListId: typeof raw.noteListId === 'string' && raw.noteListId.trim() ? raw.noteListId : null,
    assignedUserIds: Array.isArray(raw.assignedUserIds) ? raw.assignedUserIds : [],
    isPrivate: Boolean(raw.isPrivate),
    pinned: Boolean(raw.pinned),
    title: typeof raw.title === 'string' ? raw.title : 'Untitled Note',
    content: typeof raw.content === 'string' ? raw.content : '',
    color: raw.color ?? null,
    tagIds: Array.isArray(raw.tagIds) ? raw.tagIds : [],
    checklist: Array.isArray(raw.checklist) ? raw.checklist : [],
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    customFields: Array.isArray(raw.customFields) ? raw.customFields : [],
    updatedByUid: typeof raw.updatedByUid === 'string' && raw.updatedByUid ? raw.updatedByUid : null,
    createdAt: raw.createdAt || new Date(0).toISOString(),
    updatedAt: raw.updatedAt || new Date(0).toISOString(),
  };
}

export function normalizeUserProfile(
  raw: Partial<UserProfile> & { uid?: string },
  fallbackUid = ''
): UserProfile {
  const displayName = raw.displayName || raw.email?.split('@')[0] || 'Member';
  return {
    uid: raw.uid || fallbackUid,
    displayName,
    email: raw.email || '',
    initials: raw.initials || displayName.slice(0, 2).toUpperCase(),
    avatarColor: raw.avatarColor || '#1a73e8',
    ...(raw.photoURL ? { photoURL: raw.photoURL } : {}),
    householdId: raw.householdId || '',
    shareTasksWithGroup: Boolean(raw.shareTasksWithGroup),
    theme: {
      ...DEFAULT_THEME_SETTINGS,
      ...(raw.theme || {}),
    },
    dashboard: {
      showCalendarEvents: true,
      showOverdueTray: true,
      showCompletedToday: true,
      showQuickAdd: true,
      autoOpenKeyboardOnNewTask: false,
      groupTasksByList: false,
      defaultTaskSort: 'time_asc',
      manualTodaySortEnabled: false,
      todayTaskOrder: Array.isArray(raw.dashboard?.todayTaskOrder)
        ? raw.dashboard!.todayTaskOrder.filter((id): id is string => typeof id === 'string')
        : [],
      widgetListId:
        typeof raw.dashboard?.widgetListId === 'string' && raw.dashboard.widgetListId.trim()
          ? raw.dashboard.widgetListId.trim()
          : null,
      ...(raw.dashboard || {}),
    },
    bandwidth: {
      ...DEFAULT_BANDWIDTH_SETTINGS,
      ...(raw.bandwidth || {}),
      complexityMultipliers: {
        ...DEFAULT_BANDWIDTH_SETTINGS.complexityMultipliers,
        ...(raw.bandwidth?.complexityMultipliers || {}),
      },
      weekdayCapacity:
        Array.isArray(raw.bandwidth?.weekdayCapacity) &&
        raw.bandwidth!.weekdayCapacity.length === 7
          ? raw.bandwidth!.weekdayCapacity
          : DEFAULT_BANDWIDTH_SETTINGS.weekdayCapacity,
    },
    notificationsEnabled: Boolean(raw.notificationsEnabled),
    morningBriefing: {
      mode: raw.morningBriefing?.mode ?? 'in_app_banner',
      time: raw.morningBriefing?.time || '09:00',
      ...(raw.morningBriefing?.timezone ? { timezone: raw.morningBriefing.timezone } : {}),
      ...(raw.morningBriefing?.lastSentDate !== undefined
        ? { lastSentDate: raw.morningBriefing.lastSentDate }
        : {}),
      ...(raw.morningBriefing?.lastEmailSentDate !== undefined
        ? { lastEmailSentDate: raw.morningBriefing.lastEmailSentDate }
        : {}),
      ...(raw.morningBriefing?.lastPushSentDate !== undefined
        ? { lastPushSentDate: raw.morningBriefing.lastPushSentDate }
        : {}),
    },
    calendarSyncEnabled: Boolean(raw.calendarSyncEnabled),
    calendarAutoSyncOnStart: Boolean(raw.calendarAutoSyncOnStart),
    calendarTaskPushMode: raw.calendarTaskPushMode === 'manual' ? 'manual' : 'auto',
    calendarBackendConnected: Boolean(raw.calendarBackendConnected),
    ...(Array.isArray(raw.availableCalendars) ? { availableCalendars: raw.availableCalendars } : {}),
    ...(Array.isArray(raw.selectedCalendarIds) ? { selectedCalendarIds: raw.selectedCalendarIds } : {}),
    ...(typeof raw.taskCalendarId === 'string' && raw.taskCalendarId
      ? { taskCalendarId: raw.taskCalendarId }
      : {}),
    ...(Array.isArray(raw.icsCalendarFeeds) ? { icsCalendarFeeds: raw.icsCalendarFeeds } : {}),
    ...(typeof raw.lastCalendarSyncAt === 'string' ? { lastCalendarSyncAt: raw.lastCalendarSyncAt } : {}),
    ...(raw.driveSyncEnabled !== undefined ? { driveSyncEnabled: Boolean(raw.driveSyncEnabled) } : {}),
    ...(raw.driveBackendConnected !== undefined
      ? { driveBackendConnected: Boolean(raw.driveBackendConnected) }
      : {}),
    ...(raw.driveAutoSyncEnabled !== undefined
      ? { driveAutoSyncEnabled: Boolean(raw.driveAutoSyncEnabled) }
      : {}),
    ...(raw.driveIncludeNotes !== undefined
      ? { driveIncludeNotes: Boolean(raw.driveIncludeNotes) }
      : {}),
    ...(raw.driveIncludePrivate !== undefined
      ? { driveIncludePrivate: Boolean(raw.driveIncludePrivate) }
      : {}),
    ...(typeof raw.driveSnapshotFileName === 'string'
      ? { driveSnapshotFileName: raw.driveSnapshotFileName }
      : {}),
    ...(typeof raw.driveSnapshotWebViewLink === 'string'
      ? { driveSnapshotWebViewLink: raw.driveSnapshotWebViewLink }
      : {}),
    ...(typeof raw.lastDriveSyncAt === 'string' ? { lastDriveSyncAt: raw.lastDriveSyncAt } : {}),
    ...(typeof raw.driveSyncError === 'string' ? { driveSyncError: raw.driveSyncError } : {}),
    ...(typeof raw.timezone === 'string' && raw.timezone ? { timezone: raw.timezone } : {}),
    gmailSyncEnabled: Boolean(raw.gmailSyncEnabled),
    ...(Array.isArray(raw.fcmTokens) ? { fcmTokens: raw.fcmTokens } : {}),
  };
}
