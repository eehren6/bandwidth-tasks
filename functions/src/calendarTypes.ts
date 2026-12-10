export const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email',
];
export const MAX_BATCH_OPS = 450;
export const PAST_DAYS_WINDOW = 30;
export const FUTURE_DAYS_WINDOW = 60;
export const TASK_PAST_DAYS_WINDOW = 7;

export interface AvailableCalendarInfo {
  id: string;
  summary: string;
  primary: boolean;
  backgroundColor?: string;
  accessRole?: string;
}

export interface CalendarSecretDoc {
  uid: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  updatedAt: string;
}

export interface GoogleCalendarApiEvent {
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

export interface GoogleCalendarListItem {
  id: string;
  summary?: string;
  summaryOverride?: string;
  primary?: boolean;
  deleted?: boolean;
  hidden?: boolean;
  backgroundColor?: string;
  accessRole?: string;
}

export interface TaskDoc {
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
