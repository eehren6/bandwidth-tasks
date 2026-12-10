import { describe, it, expect } from 'vitest';
import { parseNaturalTaskInput, ParsedTokenKind } from './naturalLanguage';
import { Tag, UserProfile } from '../types/models';
import { DEFAULT_THEME_SETTINGS } from './theme';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';

const members: UserProfile[] = [
  {
    uid: 'u-alex',
    displayName: 'Alex',
    email: 'alex@gmail.com',
    initials: 'A',
    avatarColor: '#1a73e8',
    householdId: 'h1',
    shareTasksWithGroup: true,
    theme: DEFAULT_THEME_SETTINGS,
    dashboard: {
      showCalendarEvents: true,
      showOverdueTray: true,
      showCompletedToday: true,
      showQuickAdd: true,
    },
    bandwidth: DEFAULT_BANDWIDTH_SETTINGS,
    notificationsEnabled: false,
    calendarSyncEnabled: false,
    gmailSyncEnabled: false,
  },
  {
    uid: 'u-sam',
    displayName: 'Sam',
    email: 'sam@gmail.com',
    initials: 'S',
    avatarColor: '#006a6a',
    householdId: 'h1',
    shareTasksWithGroup: true,
    theme: DEFAULT_THEME_SETTINGS,
    dashboard: {
      showCalendarEvents: true,
      showOverdueTray: true,
      showCompletedToday: true,
      showQuickAdd: true,
    },
    bandwidth: DEFAULT_BANDWIDTH_SETTINGS,
    notificationsEnabled: false,
    calendarSyncEnabled: false,
    gmailSyncEnabled: false,
  },
];

const tags: Tag[] = [
  { id: 'tag-home', householdId: 'h1', name: 'Chores', color: '#7b1fa2' },
  { id: 'tag-quick', householdId: 'h1', name: 'Quick Win', color: '#137333' },
];

describe('Natural Language Task Parser', () => {
  it('extracts date, time, duration, complexity, @assignee, and #tag and strips them cleanly', () => {
    // 2026-11-28 is Saturday
    const result = parseNaturalTaskInput(
      'Clean kitchen tomorrow 2:30pm 1h30m high @Sam #chores',
      { todayStr: '2026-11-28', members, tags }
    );

    expect(result.cleanTitle).toBe('Clean kitchen');
    expect(result.scheduledDate).toBe('2026-11-29');
    expect(result.scheduledTime).toBe('14:30');
    expect(result.durationMinutes).toBe(90);
    expect(result.complexity).toBe('high');
    expect(result.assigneeId).toBe('u-sam');
    expect(result.tagIds).toEqual(['tag-home']);
  });

  it('parses weekday names, explicit % override, and decimal hours', () => {
    // 2026-11-28 is Saturday -> Monday is 2026-11-30
    const result = parseNaturalTaskInput('Prep slides mon 1.5h 35%', {
      todayStr: '2026-11-28',
    });
    expect(result.cleanTitle).toBe('Prep slides');
    expect(result.scheduledDate).toBe('2026-11-30');
    expect(result.durationMinutes).toBe(90);
    expect(result.bandwidthOverridePct).toBe(35);
  });

  it('supports 1-tap undo via ignoredKinds so normal words are preserved in title', () => {
    const ignored = new Set<ParsedTokenKind>(['complexity']);
    const result = parseNaturalTaskInput('Pick up high chair tomorrow 30m', {
      todayStr: '2026-11-28',
      ignoredKinds: ignored,
    });
    expect(result.cleanTitle).toBe('Pick up high chair');
    expect(result.complexity).toBeNull();
    expect(result.scheduledDate).toBe('2026-11-29');
    expect(result.durationMinutes).toBe(30);
  });

  it('parses priority tokens (p1/p2/p3, !high/!med/!low, !!!/!!)', () => {
    const high = parseNaturalTaskInput('Pay taxes p1 tomorrow', { todayStr: '2026-11-28' });
    expect(high.cleanTitle).toBe('Pay taxes');
    expect(high.priority).toBe('high');

    const med = parseNaturalTaskInput('Order filter !med 15m', { todayStr: '2026-11-28' });
    expect(med.cleanTitle).toBe('Order filter');
    expect(med.priority).toBe('medium');

    const low = parseNaturalTaskInput('Sort photos !low', { todayStr: '2026-11-28' });
    expect(low.cleanTitle).toBe('Sort photos');
    expect(low.priority).toBe('low');
  });

  it('parses the someday keyword and clears scheduledDate', () => {
    const res = parseNaturalTaskInput('Learn woodworking someday 2h low', {
      todayStr: '2026-11-28',
    });
    expect(res.cleanTitle).toBe('Learn woodworking');
    expect(res.isSomeday).toBe(true);
    expect(res.scheduledDate).toBeNull();
    expect(res.durationMinutes).toBe(120);
    expect(res.complexity).toBe('low');
  });

  it('rejects rolled-over invalid dates and does not treat prose fractions as dates', () => {
    const feb30 = parseNaturalTaskInput('Dentist feb 30', { todayStr: '2026-11-28' });
    expect(feb30.scheduledDate).toBeNull();
    expect(feb30.cleanTitle).toBe('Dentist feb 30');

    const slashInvalid = parseNaturalTaskInput('Check 2/30 invoice', { todayStr: '2026-11-28' });
    expect(slashInvalid.scheduledDate).toBeNull();

    const fraction = parseNaturalTaskInput('Read 1/2 of chapter', { todayStr: '2026-11-28' });
    expect(fraction.scheduledDate).toBeNull();
    expect(fraction.cleanTitle).toBe('Read 1/2 of chapter');
  });
});
