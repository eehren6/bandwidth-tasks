export type ComplexityLevel = 'low' | 'medium' | 'high' | 'draining';
export type TaskPriority = 'none' | 'low' | 'medium' | 'high';

export type RecurrenceMode = 'fixed' | 'after_completion';
export type RecurrenceUnit = 'days' | 'weeks' | 'months' | 'years';
export type RecurrenceEditScope = 'this' | 'following' | 'all';

export interface RecurrenceRule {
  mode: RecurrenceMode;
  interval: number;
  unit: RecurrenceUnit;
  /** 0 = Sunday ... 6 = Saturday. Used when mode === 'fixed' and unit === 'weeks'. */
  weekdays?: number[];
  /** Original day-of-month (1-31) for monthly/yearly rules so 31st/Feb 29 never drift permanently. */
  anchorDay?: number;
  endDate?: string | null;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskReminder {
  id: string;
  /** ISO datetime string (local or UTC) */
  triggerAt: string;
  /** UID of the workspace member who receives the push reminder */
  targetUid: string;
  sent: boolean;
  note?: string;
}

export interface GmailSource {
  threadId: string;
  messageId?: string;
  subject: string;
  snippet?: string;
  permalink: string;
}

export type AssignmentStatus = 'accepted' | 'pending' | 'declined';

export interface Task {
  id: string;
  householdId: string;
  listId: string;
  isPrivate: boolean;
  ownerId: string;
  assigneeId: string;
  /** Optional list of member UIDs when a task was assigned to multiple people together */
  sharedAssigneeIds?: string[];
  /** Tracks incoming tasks assigned by another workspace member */
  assignmentStatus?: AssignmentStatus;
  assignedByUid?: string | null;
  declinedByUid?: string | null;
  declineReason?: string | null;
  /** Workspace member UIDs watching this task to receive a notification when completed */
  watcherUids?: string[];
  title: string;
  notes: string;
  attachments?: NoteAttachment[];
  tagIds: string[];
  subtasks: Subtask[];
  status: 'todo' | 'done';
  /** YYYY-MM-DD local date string, or null if unscheduled */
  scheduledDate: string | null;
  /** HH:mm 24-hour local time, or null if all-day / anytime */
  scheduledTime: string | null;
  /** When true, parks the task in the Someday bucket (excluded from active/overdue queues) */
  isSomeday?: boolean;
  durationMinutes: number | null;
  complexity: ComplexityLevel | null;
  /** 4-level task priority (defaults to 'none') */
  priority?: TaskPriority;
  /** Manual override percentage; when null, calculated from duration + complexity */
  bandwidthOverridePct: number | null;
  /** Optional adjusted percentage logged after completion */
  actualBandwidthPct: number | null;
  recurrence: RecurrenceRule | null;
  /** Shared identifier linking occurrences of the same repeating task series */
  recurrenceSeriesId?: string | null;
  reminders: TaskReminder[];
  googleCalendarEventId: string | null;
  googleCalendarSyncedAt?: string | null;
  gmailSource: GmailSource | null;
  completedAt: string | null;
  /** When set, hides a completed task from Today's Completed list while preserving daily Bandwidth & History */
  clearedFromTodayAt?: string | null;
  /** When true, archives a missed recurring task so it stays in past-day Bandwidth/History without cluttering Overdue or All Tasks */
  archived?: boolean;
  /** UID of the member who last updated this task (used for live sync & shared update alerts) */
  updatedByUid?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ListSortMode =
  | 'priority_desc'
  | 'bandwidth_desc'
  | 'time_asc'
  | 'due_asc'
  | 'created_desc'
  | 'title_asc';
export type ListGroupMode = 'none' | 'assignee' | 'complexity' | 'tag';
export type ListDefaultScheduleMode = 'today' | 'tomorrow' | 'none' | 'someday';

export interface TaskListDefaults {
  /** Default difficulty / complexity for new tasks in this list */
  complexity?: ComplexityLevel | null;
  /** Default scheduled date behavior for new tasks in this list */
  scheduledDateMode?: ListDefaultScheduleMode;
  /** Default assignee UID for new tasks in this list */
  assigneeId?: string | null;
  /** Default tag IDs for new tasks in this list */
  tagIds?: string[];
}

export interface TaskList {
  id: string;
  householdId: string;
  name: string;
  description?: string;
  icon: string;
  color: string;
  isPrivate: boolean;
  isFavorite?: boolean;
  ownerId: string;
  defaultSort: ListSortMode;
  defaultGroup: ListGroupMode;
  order: number;
  /** Optional per-list defaults applied when creating new tasks in this list */
  defaults?: TaskListDefaults;
}

export interface Tag {
  id: string;
  householdId: string;
  name: string;
  color: string;
}

/* ==========================================================================
   Notes Feature (Lists of stuff, Images, Custom Fields with Phone Masking)
   ========================================================================== */

export interface NoteChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface NoteAttachment {
  id: string;
  name: string;
  /** Compressed data URL (local) or Firebase Storage download URL */
  dataUrl: string;
  /** Optional Firebase Storage path for cleanup on delete */
  storagePath?: string;
  mimeType: string;
  /** Optional file size in bytes (for non-image or general file attachments) */
  sizeBytes?: number;
  /** Distinguishes inline image previews from general file attachments (PDFs, docs, etc.) */
  kind?: 'image' | 'file';
  addedAt: string;
}

export interface NoteList {
  id: string;
  householdId: string;
  name: string;
  description?: string;
  icon: string;
  color: string;
  isPrivate: boolean;
  isFavorite?: boolean;
  ownerId: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export type NoteFieldType = 'phone' | 'text' | 'secret' | 'url' | 'email' | 'address';

export interface NoteCustomField {
  id: string;
  label: string;
  type: NoteFieldType;
  value: string;
  /** Mask sensitive values (e.g. phone numbers or codes) until revealed */
  masked?: boolean;
}

export interface Note {
  id: string;
  householdId: string;
  ownerId: string;
  /** Optional NoteList ID organizing this note inside the Notes view */
  noteListId?: string | null;
  /** Optional workspace member UIDs this note is assigned/shared with */
  assignedUserIds?: string[];
  isPrivate: boolean;
  pinned: boolean;
  title: string;
  content: string;
  color: string | null;
  tagIds: string[];
  checklist: NoteChecklistItem[];
  attachments: NoteAttachment[];
  customFields: NoteCustomField[];
  /** UID of the member who last updated this note (used for live sync & shared update alerts) */
  updatedByUid?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEventItem {
  id: string;
  uid: string;
  householdId: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  startTime: string;
  /** HH:mm */
  endTime: string;
  durationMinutes: number;
  title: string;
  complexity: ComplexityLevel;
  excludeFromBandwidth: boolean;
  calendarName: string;
  calendarId?: string | null;
  source?: 'google' | 'ics';
  feedId?: string | null;
  isAppManagedTask?: boolean;
  /** Original Google Calendar event ID (for deep-linking / updates) */
  googleEventId?: string | null;
  /** Direct Google Calendar event URL returned by Calendar API v3 (`htmlLink`) */
  htmlLink?: string | null;
}

export interface DailyCapacityOverride {
  id: string;
  uid: string;
  householdId: string;
  /** YYYY-MM-DD */
  date: string;
  capacityPct: number;
  label: string;
}

export interface ThemeSettings {
  seedColor: string;
  mode: 'light' | 'dark' | 'system';
  density: 'comfortable' | 'compact';
}

export interface DashboardSettings {
  showCalendarEvents: boolean;
  showOverdueTray: boolean;
  showCompletedToday: boolean;
  showQuickAdd: boolean;
  /** Automatically focus the title field / open the keyboard when creating a new task */
  autoOpenKeyboardOnNewTask?: boolean;
  /** Group open tasks by List with collapsible sections in Today & All Tasks */
  groupTasksByList?: boolean;
  /** Default sort order for Today & All Tasks views */
  defaultTaskSort?: ListSortMode;
  /** Allow dragging Today's tasks into a custom manual order */
  manualTodaySortEnabled?: boolean;
  /** Persisted task ID order for Today when manualTodaySortEnabled is on */
  todayTaskOrder?: string[];
  /** List ID shown in the main Android home-screen widget ('today' or null = Today view) */
  widgetListId?: string | null;
}

export type MorningBriefingMode = 'in_app_banner' | 'email' | 'both' | 'off';

export interface MorningBriefingSettings {
  mode: MorningBriefingMode;
  /** 24-hour HH:mm local time (default "09:00") */
  time: string;
  /** IANA timezone (e.g. "America/New_York") used by scheduled Cloud Function */
  timezone?: string;
  /** Optional override email address; defaults to user's Google account email */
  emailTo?: string;
  /** Last YYYY-MM-DD date a server briefing was dispatched (prevents duplicates) */
  lastSentDate?: string | null;
  /** Last YYYY-MM-DD date a server briefing email was successfully sent */
  lastEmailSentDate?: string | null;
  /** Last YYYY-MM-DD date a server briefing push/banner was dispatched */
  lastPushSentDate?: string | null;
}

export interface BandwidthSettings {
  metricName: string;
  dailyActiveHours: number;
  /** Sun=0 through Sat=6 capacity percentages */
  weekdayCapacity: [number, number, number, number, number, number, number];
  includeCalendarEvents: boolean;
  defaultCalendarComplexity: ComplexityLevel;
  warningThresholdPct: number;
  complexityMultipliers: Record<ComplexityLevel, number>;
}

export interface AvailableCalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor?: string;
  accessRole?: string;
}

export interface IcsCalendarFeedInfo {
  id: string;
  name: string;
  host: string;
  enabled: boolean;
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  initials: string;
  avatarColor: string;
  photoURL?: string;
  householdId: string;
  /** Opt-in: allow other workspace members to browse your non-private tasks */
  shareTasksWithGroup: boolean;
  theme: ThemeSettings;
  dashboard: DashboardSettings;
  bandwidth: BandwidthSettings;
  notificationsEnabled: boolean;
  morningBriefing?: MorningBriefingSettings;
  calendarSyncEnabled: boolean;
  calendarAutoSyncOnStart?: boolean;
  calendarTaskPushMode?: 'auto' | 'manual';
  calendarBackendConnected?: boolean;
  availableCalendars?: AvailableCalendarInfo[];
  selectedCalendarIds?: string[];
  taskCalendarId?: string;
  icsCalendarFeeds?: IcsCalendarFeedInfo[];
  lastCalendarSyncAt?: string | null;
  driveSyncEnabled?: boolean;
  driveBackendConnected?: boolean;
  driveAutoSyncEnabled?: boolean;
  driveIncludeNotes?: boolean;
  driveIncludePrivate?: boolean;
  driveSnapshotFileName?: string | null;
  driveSnapshotWebViewLink?: string | null;
  lastDriveSyncAt?: string | null;
  driveSyncError?: string | null;
  timezone?: string;
  gmailSyncEnabled: boolean;
  fcmTokens?: string[];
}

export const MAX_WORKSPACE_MEMBERS = 5;

export interface Household {
  id: string;
  name: string;
  inviteCode: string;
  memberUids: string[];
  memberEmails: string[];
  createdAt: string;
}

export type ActiveNavView =
  | { type: 'today' }
  | { type: 'all_tasks' }
  | { type: 'upcoming' }
  | { type: 'someday' }
  | { type: 'notes' }
  | { type: 'history' }
  | { type: 'help' }
  | { type: 'list'; listId: string }
  | { type: 'tags'; tagId?: string }
  | { type: 'settings' };
