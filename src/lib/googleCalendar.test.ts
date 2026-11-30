import { describe, expect, it } from 'vitest';
import {
  buildGoogleEventBodyFromTask,
  extractTaskPatchFromGoogleEvent,
  mapGoogleEventsToCalendarItems,
} from './googleCalendar';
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
});
