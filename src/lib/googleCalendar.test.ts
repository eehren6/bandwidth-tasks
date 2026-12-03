import { describe, expect, it } from 'vitest';
import {
  buildGoogleEventBodyFromTask,
  clearStoredCalendarToken,
  extractTaskPatchFromGoogleEvent,
  getCalendarDayUrl,
  getCalendarEventOpenUrl,
  getStoredCalendarToken,
  mapGoogleEventsToCalendarItems,
  saveStoredCalendarToken,
} from './googleCalendar';
import { normalizeTask, normalizeUserProfile } from './normalize';
import { CalendarEventItem, Task } from '../types/models';

const baseTask: Task = {
  id: 'task-1',
  householdId: 'hh-1',
  listId: 'list-1',
  isPrivate: false,
  ownerId: 'u1',
  assigneeId: 'u1',
  assignmentStatus: 'accepted',
  assignedByUid: null,
  declineReason: null,
  title: 'Dentist Appointment',
  notes: 'Bring insurance card',
  attachments: [],
  tagIds: [],
  subtasks: [],
  status: 'todo',
  scheduledDate: '2026-12-01',
  scheduledTime: '14:30',
  durationMinutes: 45,
  complexity: 'medium',
  bandwidthOverridePct: null,
  actualBandwidthPct: null,
  recurrence: null,
  reminders: [],
  googleCalendarEventId: null,
  gmailSource: null,
  completedAt: null,
  createdAt: '2026-11-30T10:00:00.000Z',
  updatedAt: '2026-11-30T10:00:00.000Z',
};

describe('googleCalendar helpers', () => {
  it('maps external timed Google Calendar events and preserves existing overrides', () => {
    const existing: CalendarEventItem[] = [
      {
        id: 'u1_evt-123',
        uid: 'u1',
        householdId: 'hh-1',
        date: '2026-12-01',
        startTime: '09:00',
        endTime: '10:00',
        durationMinutes: 60,
        title: 'Standup',
        complexity: 'high',
        excludeFromBandwidth: true,
        calendarName: 'Google Calendar',
      },
    ];

    const mapped = mapGoogleEventsToCalendarItems({
      events: [
        {
          id: 'evt-123',
          summary: 'Standup',
          start: { dateTime: '2026-12-01T09:00:00' },
          end: { dateTime: '2026-12-01T10:00:00' },
        },
        {
          id: 'evt-all-day',
          summary: 'Holiday',
          start: { date: '2026-12-01' },
          end: { date: '2026-12-02' },
        },
        {
          id: 'evt-managed',
          summary: 'Dentist Appointment',
          start: { dateTime: '2026-12-01T14:30:00' },
          end: { dateTime: '2026-12-01T15:15:00' },
          extendedProperties: { private: { bandwidthTaskId: 'task-1' } },
        },
      ],
      uid: 'u1',
      householdId: 'hh-1',
      defaultComplexity: 'medium',
      existingEvents: existing,
    });

    expect(mapped).toHaveLength(1);
    expect(mapped[0].id).toBe('u1_evt-123');
    expect(mapped[0].complexity).toBe('high');
    expect(mapped[0].excludeFromBandwidth).toBe(true);
    expect(mapped[0].durationMinutes).toBe(60);
  });

  it('builds timed and all-day Google Calendar event payloads with bandwidthTaskId tag', () => {
    const timed = buildGoogleEventBodyFromTask(baseTask);
    expect(timed.summary).toBe('Dentist Appointment');
    expect((timed.start as { dateTime?: string }).dateTime).toBeTruthy();
    expect(
      (timed.extendedProperties as { private: { bandwidthTaskId: string } }).private.bandwidthTaskId
    ).toBe('task-1');

    const allDay = buildGoogleEventBodyFromTask({ ...baseTask, scheduledTime: null });
    expect((allDay.start as { date?: string }).date).toBe('2026-12-01');
    expect((allDay.end as { date?: string }).date).toBe('2026-12-02');
  });

  it('extracts schedule updates when a synced event is moved in Google Calendar', () => {
    const patch = extractTaskPatchFromGoogleEvent(
      { ...baseTask, googleCalendarEventId: 'gcal-1' },
      {
        id: 'gcal-1',
        summary: 'Dentist Appointment',
        start: { dateTime: '2026-12-02T16:00:00' },
        end: { dateTime: '2026-12-02T17:00:00' },
      }
    );

    expect(patch).toEqual({
      googleCalendarEventId: 'gcal-1',
      scheduledDate: '2026-12-02',
      scheduledTime: '16:00',
      durationMinutes: 60,
    });
  });

  it('clears googleCalendarEventId when the calendar event is cancelled', () => {
    const patch = extractTaskPatchFromGoogleEvent(
      { ...baseTask, googleCalendarEventId: 'gcal-1' },
      { id: 'gcal-1', status: 'cancelled' }
    );
    expect(patch).toEqual({ googleCalendarEventId: null });
  });

  it('captures htmlLink during sync and resolves exact or day-view calendar URLs', () => {
    const mapped = mapGoogleEventsToCalendarItems({
      events: [
        {
          id: 'evt-link',
          summary: 'Doctor Visit',
          htmlLink: 'https://www.google.com/calendar/event?eid=abc123',
          start: { dateTime: '2026-12-05T11:00:00' },
          end: { dateTime: '2026-12-05T11:45:00' },
        },
      ],
      uid: 'u1',
      householdId: 'hh-1',
      defaultComplexity: 'medium',
      existingEvents: [],
    });

    expect(mapped[0].googleEventId).toBe('evt-link');
    expect(mapped[0].htmlLink).toBe('https://www.google.com/calendar/event?eid=abc123');
    expect(getCalendarEventOpenUrl(mapped[0])).toBe(
      'https://www.google.com/calendar/event?eid=abc123'
    );
    expect(getCalendarEventOpenUrl({ date: '2026-12-05', htmlLink: null })).toBe(
      'https://calendar.google.com/calendar/r/day/2026/12/5'
    );
    expect(getCalendarDayUrl(null)).toBe('https://calendar.google.com/calendar/r');
  });

  it('persists and clears calendar access tokens across sessions and normalizes calendarAutoSyncOnStart', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const prevLocal = (globalThis as { localStorage?: unknown }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      value: fakeStorage,
      configurable: true,
      writable: true,
    });
    try {
      clearStoredCalendarToken();
      expect(getStoredCalendarToken('u1')).toBeNull();
      saveStoredCalendarToken('u1', 'tok-123', 3600);
      expect(getStoredCalendarToken('u1')).toBe('tok-123');
      expect(getStoredCalendarToken('u2')).toBeNull();
      clearStoredCalendarToken();
      expect(getStoredCalendarToken('u1')).toBeNull();
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevLocal,
        configurable: true,
        writable: true,
      });
    }

    const defaulted = normalizeUserProfile({ uid: 'u1' }, 'u1');
    expect(defaulted.calendarAutoSyncOnStart).toBe(false);
    expect(defaulted.calendarTaskPushMode).toBe('auto');
    expect(defaulted.calendarBackendConnected).toBe(false);
    const enabled = normalizeUserProfile(
      {
        uid: 'u1',
        calendarAutoSyncOnStart: true,
        calendarTaskPushMode: 'manual',
        calendarBackendConnected: true,
        selectedCalendarIds: ['primary', 'work@example.com'],
        availableCalendars: [
          { id: 'primary', summary: 'Personal', primary: true },
          { id: 'work@example.com', summary: 'Work', primary: false, backgroundColor: '#1a73e8' },
        ],
        lastCalendarSyncAt: '2026-12-03T18:00:00.000Z',
        timezone: 'America/New_York',
      },
      'u1'
    );
    expect(enabled.calendarAutoSyncOnStart).toBe(true);
    expect(enabled.calendarTaskPushMode).toBe('manual');
    expect(enabled.calendarBackendConnected).toBe(true);
    expect(enabled.selectedCalendarIds).toEqual(['primary', 'work@example.com']);
    expect(enabled.availableCalendars).toHaveLength(2);
    expect(enabled.lastCalendarSyncAt).toBe('2026-12-03T18:00:00.000Z');
    expect(enabled.timezone).toBe('America/New_York');

    const normTask = normalizeTask({
      ...baseTask,
      googleCalendarEventId: 'evt-9',
      googleCalendarSyncedAt: '2026-12-03T18:00:00.000Z',
    });
    expect(normTask.googleCalendarSyncedAt).toBe('2026-12-03T18:00:00.000Z');
  });
});
