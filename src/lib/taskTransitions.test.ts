import { describe, expect, it } from 'vitest';
import { Task } from '../types/models';
import {
  applyTaskUpdate,
  buildAcceptedTaskPatch,
  buildDeclinedTaskPatch,
  completeOrReopenTask,
} from './taskTransitions';

function makeSampleTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    householdId: 'hh-1',
    listId: 'list-1',
    isPrivate: false,
    ownerId: 'user-eli',
    assigneeId: 'user-michal',
    assignmentStatus: 'pending',
    assignedByUid: 'user-eli',
    declinedByUid: null,
    declineReason: null,
    watcherUids: [],
    title: 'Call pharmacy',
    notes: '',
    attachments: [],
    tagIds: [],
    subtasks: [{ id: 'st-1', title: 'Check Rx number', done: true }],
    status: 'todo',
    scheduledDate: '2026-11-30',
    scheduledTime: null,
    durationMinutes: 15,
    complexity: 'low',
    bandwidthOverridePct: null,
    actualBandwidthPct: 5,
    recurrence: null,
    reminders: [],
    googleCalendarEventId: 'gcal-123',
    gmailSource: null,
    completedAt: null,
    clearedFromTodayAt: null,
    createdAt: '2026-11-30T10:00:00.000Z',
    updatedAt: '2026-11-30T10:00:00.000Z',
    ...overrides,
  };
}

describe('taskTransitions', () => {
  it('accepts an assigned task and deduplicates watcherUids when keepAssignerAsWatcher is true', () => {
    const task = makeSampleTask({ watcherUids: ['user-eli'] });
    const { patch, addedWatcherUid } = buildAcceptedTaskPatch(task, 'user-michal', true);
    expect(addedWatcherUid).toBe('user-eli');
    expect(patch.assignmentStatus).toBe('accepted');
    expect(patch.watcherUids).toEqual(['user-eli']);
  });

  it('declines an assigned task without triggering reassignedToOther, and Undo restores pending', () => {
    const task = makeSampleTask();
    const { patch, undoPatch, returnToUid } = buildDeclinedTaskPatch(
      task,
      'user-michal',
      'Michal',
      'Busy today'
    );
    expect(returnToUid).toBe('user-eli');

    // Step 1: Michal declines -> returns to Eli with 'declined' (NOT 'pending'!)
    const declinedRes = applyTaskUpdate(task, patch, 'user-michal', '2026-11-30T11:00:00.000Z');
    expect(declinedRes.reassignedToOther).toBe(false);
    expect(declinedRes.updated.assignmentStatus).toBe('declined');
    expect(declinedRes.updated.assigneeId).toBe('user-eli');
    expect(declinedRes.updated.declinedByUid).toBe('user-michal');
    expect(declinedRes.updated.declineReason).toBe('Busy today');

    // Step 2: Michal taps floating Undo -> restores 'pending' back to Michal (NOT 'accepted'!)
    const undoneRes = applyTaskUpdate(
      declinedRes.updated,
      undoPatch,
      'user-michal',
      '2026-11-30T11:00:02.000Z'
    );
    expect(undoneRes.updated.assignmentStatus).toBe('pending');
    expect(undoneRes.updated.assigneeId).toBe('user-michal');
    expect(undoneRes.updated.declineReason).toBeNull();
  });

  it('marks task pending when assigner reassigns a declined task to another member', () => {
    const declined = makeSampleTask({
      assigneeId: 'user-eli',
      assignmentStatus: 'declined',
      declinedByUid: 'user-michal',
      declineReason: 'Busy today',
    });
    const res = applyTaskUpdate(
      declined,
      { assigneeId: 'user-sam' },
      'user-eli',
      '2026-11-30T12:00:00.000Z'
    );
    expect(res.reassignedToOther).toBe(true);
    expect(res.updated.assignmentStatus).toBe('pending');
    expect(res.updated.assignedByUid).toBe('user-eli');
    expect(res.updated.declineReason).toBeNull();
  });

  it('spawns next recurring occurrence with reset subtasks and cleared metadata on completion', () => {
    const recurring = makeSampleTask({
      assigneeId: 'user-eli',
      assignmentStatus: 'accepted',
      recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
    });
    const res = completeOrReopenTask(
      recurring,
      '2026-11-30',
      '2026-11-30T14:00:00.000Z',
      () => 'task-next'
    );
    expect(res.completedTask?.status).toBe('done');
    expect(res.nextRecurringTask?.id).toBe('task-next');
    expect(res.nextRecurringTask?.scheduledDate).toBe('2026-12-01');
    expect(res.nextRecurringTask?.subtasks[0].done).toBe(false);
    expect(res.nextRecurringTask?.actualBandwidthPct).toBeNull();
    expect(res.nextRecurringTask?.googleCalendarEventId).toBeNull();
  });

  it('clears completedAt, clearedFromTodayAt, and actualBandwidthPct when reopening a done task', () => {
    const doneTask = makeSampleTask({
      status: 'done',
      completedAt: '2026-11-30T14:00:00.000Z',
      clearedFromTodayAt: '2026-11-30T15:00:00.000Z',
      actualBandwidthPct: 12,
    });
    const res = completeOrReopenTask(
      doneTask,
      '2026-11-30',
      '2026-11-30T16:00:00.000Z',
      () => 'unused'
    );
    expect(res.reopenPatch).toEqual({
      status: 'todo',
      completedAt: null,
      clearedFromTodayAt: null,
      actualBandwidthPct: null,
    });
  });
});
