import { describe, it, expect } from 'vitest';
import {
  buildChangedFieldsPatch,
  flattenNestedPatch,
  mergeReminderSentState,
  stripUndefined,
} from './storeHelpers';
import type { TaskReminder } from '../types/models';

describe('storeHelpers', () => {
  it('stripUndefined removes undefined keys while preserving non-plain sentinel instances', () => {
    class MockFieldValue {
      readonly kind = 'arrayRemove';
    }
    const sentinel = new MockFieldValue();
    const cleaned = stripUndefined({
      title: 'Test',
      removed: undefined,
      tagIds: sentinel,
      nested: { keep: 1, drop: undefined },
    });
    expect(cleaned).toEqual({
      title: 'Test',
      tagIds: sentinel,
      nested: { keep: 1 },
    });
    expect(cleaned.tagIds).toBe(sentinel);
  });

  it('buildChangedFieldsPatch returns only modified fields, skips protected keys, and emits deletedValue for cleared fields', () => {
    const DELETE_SENTINEL = { __sentinel: 'deleteField' };
    const before = {
      id: 't-1',
      title: 'Old',
      notes: 'Same',
      tagIds: ['a'],
      sharedAssigneeIds: ['u1', 'u2'] as string[] | undefined,
      googleCalendarEventId: 'ev-1',
    };
    const after = {
      id: 't-1',
      title: 'New',
      notes: 'Same',
      tagIds: ['a'],
      sharedAssigneeIds: undefined as string[] | undefined,
      googleCalendarEventId: 'ev-2',
    };
    const patch = buildChangedFieldsPatch(before, after, {
      skipKeys: new Set(['googleCalendarEventId']),
      deletedValue: DELETE_SENTINEL,
    });
    expect(patch).toEqual({
      title: 'New',
      sharedAssigneeIds: DELETE_SENTINEL,
    });
  });

  it('mergeReminderSentState preserves sent: true for unchanged reminders', () => {
    const existing: TaskReminder[] = [
      { id: 'r1', triggerAt: '2026-12-10T09:00:00Z', targetUid: 'u1', sent: true },
      { id: 'r2', triggerAt: '2026-12-10T10:00:00Z', targetUid: 'u1', sent: true },
    ];
    const incoming: TaskReminder[] = [
      // Unchanged triggerAt & targetUid -> keep sent: true
      { id: 'r1', triggerAt: '2026-12-10T09:00:00Z', targetUid: 'u1', sent: false },
      // Rescheduled triggerAt -> allow sent: false so it fires at new time
      { id: 'r2', triggerAt: '2026-12-11T10:00:00Z', targetUid: 'u1', sent: false },
    ];
    const merged = mergeReminderSentState(existing, incoming);
    expect(merged[0].sent).toBe(true);
    expect(merged[1].sent).toBe(false);
  });

  it('flattenNestedPatch converts nested settings to Firestore dotted paths', () => {
    expect(
      flattenNestedPatch('morningBriefing', {
        mode: 'email',
        time: '08:30',
        unused: undefined,
      })
    ).toEqual({
      'morningBriefing.mode': 'email',
      'morningBriefing.time': '08:30',
    });
  });
});
