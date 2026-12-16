import { describe, expect, it } from 'vitest';
import { Task } from '../types/models';
import {
  applyRecurringTaskDelete,
  applyRecurringTaskUpdate,
  applyTaskUpdate,
  buildAcceptedTaskPatch,
  buildDeclinedTaskPatch,
  completeOrReopenTask,
  isSameRecurrenceSeries,
  rolloverExpiredRecurringTasks,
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
    expect(res.updated.declinedByUid).toBeNull();
    expect(res.updated.declineReason).toBeNull();
  });

  it('clears declined queue state when assigner keeps/edits a declined task for themselves', () => {
    const declined = makeSampleTask({
      assigneeId: 'user-eli',
      assignmentStatus: 'declined',
      declinedByUid: 'user-michal',
      declineReason: 'Busy today',
    });
    const res = applyTaskUpdate(
      declined,
      {
        title: 'Updated title',
        assignmentStatus: 'accepted',
        declinedByUid: null,
        declineReason: null,
      },
      'user-eli',
      '2026-11-30T12:05:00.000Z'
    );
    expect(res.reassignedToOther).toBe(false);
    expect(res.updated.assignmentStatus).toBe('accepted');
    expect(res.updated.assigneeId).toBe('user-eli');
    expect(res.updated.declinedByUid).toBeNull();
    expect(res.updated.declineReason).toBeNull();
  });

  it('spawns next recurring occurrence with deterministic ID, shifted reminders, and reset subtasks', () => {
    const recurring = makeSampleTask({
      id: 'task-daily-1',
      assigneeId: 'user-eli',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-11-30',
      recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
      reminders: [
        {
          id: 'rem-1',
          triggerAt: '2026-11-30T09:00:00.000Z',
          targetUid: 'user-eli',
          sent: true,
        },
      ],
    });
    const res = completeOrReopenTask(
      recurring,
      '2026-11-30',
      '2026-11-30T14:00:00.000Z',
      () => 'fallback-unused'
    );
    expect(res.completedTask?.status).toBe('done');
    // Deterministic ID prevents duplicates on complete -> reopen -> complete or multi-device races
    expect(res.nextRecurringTask?.id).toBe('task-task-daily-1_2026-12-01');
    expect(res.nextRecurringTask?.scheduledDate).toBe('2026-12-01');
    expect(res.nextRecurringTask?.subtasks[0].done).toBe(false);
    expect(res.nextRecurringTask?.actualBandwidthPct).toBeNull();
    expect(res.nextRecurringTask?.googleCalendarEventId).toBeNull();
    // Reminders shifted forward by 1 day with sent reset to false and fresh ID
    expect(res.nextRecurringTask?.reminders).toHaveLength(1);
    expect(res.nextRecurringTask?.reminders[0].triggerAt).toBe('2026-12-01T09:00:00.000Z');
    expect(res.nextRecurringTask?.reminders[0].sent).toBe(false);
    expect(res.nextRecurringTask?.reminders[0].id).not.toBe('rem-1');
  });

  it('sets creator as ownerId and pending status when completing another member recurring task', () => {
    const recurring = makeSampleTask({
      id: 'task-other-1',
      ownerId: 'user-eli',
      assigneeId: 'user-michal',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-12-05',
      recurrence: { mode: 'after_completion', interval: 1, unit: 'months' },
    });
    const res = completeOrReopenTask(
      recurring,
      '2026-12-10',
      '2026-12-10T14:00:00.000Z',
      () => 'unused',
      'user-eli'
    );
    expect(res.nextRecurringTask?.ownerId).toBe('user-eli');
    expect(res.nextRecurringTask?.assignmentStatus).toBe('pending');
    expect(res.nextRecurringTask?.scheduledDate).toBe('2027-01-10');
    expect(res.nextRecurringTask?.recurrence?.anchorDay).toBeUndefined();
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

  it('links completed and spawned recurring occurrences with a shared recurrenceSeriesId', () => {
    const legacyRecurring = makeSampleTask({
      id: 'task-legacy',
      assigneeId: 'user-eli',
      assignmentStatus: 'accepted',
      recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
      recurrenceSeriesId: null,
    });
    const res = completeOrReopenTask(
      legacyRecurring,
      '2026-11-30',
      '2026-11-30T14:00:00.000Z',
      () => 'task-next'
    );
    expect(res.completedTask?.recurrenceSeriesId).toBe('task-legacy');
    expect(res.nextRecurringTask?.recurrenceSeriesId).toBe('task-legacy');
  });

  it('N12: preserves assignmentStatus when a non-assignee (e.g. owner) completes a pending or declined task', () => {
    const pendingTask = makeSampleTask({
      id: 'task-pending',
      ownerId: 'user-eli',
      assigneeId: 'user-michal',
      assignmentStatus: 'pending',
    });
    const resByOwner = completeOrReopenTask(
      pendingTask,
      '2026-11-30',
      '2026-11-30T14:00:00.000Z',
      () => 'unused',
      'user-eli'
    );
    expect(resByOwner.completedTask?.status).toBe('done');
    expect(resByOwner.completedTask?.assignmentStatus).toBe('pending');

    const resByAssignee = completeOrReopenTask(
      pendingTask,
      '2026-11-30',
      '2026-11-30T14:00:00.000Z',
      () => 'unused',
      'user-michal'
    );
    expect(resByAssignee.completedTask?.status).toBe('done');
    expect(resByAssignee.completedTask?.assignmentStatus).toBe('accepted');
  });

  it('edits only this recurring occurrence and spawns next repeat from original template', () => {
    const dailyRule = { mode: 'fixed' as const, interval: 1, unit: 'days' as const };
    const pastDone = makeSampleTask({
      id: 't-past',
      ownerId: 'user-eli',
      assigneeId: 'user-michal',
      assignmentStatus: 'accepted',
      title: 'Take vitamins',
      status: 'done',
      scheduledDate: '2026-11-29',
      completedAt: '2026-11-29T09:00:00.000Z',
      actualBandwidthPct: 5,
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });
    const current = makeSampleTask({
      id: 't-today',
      ownerId: 'user-eli',
      assigneeId: 'user-michal',
      assignmentStatus: 'accepted',
      title: 'Take vitamins',
      status: 'todo',
      scheduledDate: '2026-11-30',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });

    const res = applyRecurringTaskUpdate(
      [pastDone, current],
      't-today',
      { title: 'Take vitamins + B12', scheduledTime: '16:00', recurrence: dailyRule },
      'this',
      'user-michal',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 't-tomorrow',
      () => 'series-new'
    );

    expect(res.updatedTasks).toHaveLength(1);
    expect(res.updatedTasks[0].title).toBe('Take vitamins + B12');
    expect(res.updatedTasks[0].recurrence).toBeNull();
    expect(res.updatedTasks[0].recurrenceSeriesId).toBeNull();

    expect(res.createdTasks).toHaveLength(1);
    expect(res.createdTasks[0].id).toBe('task-series-1_2026-12-01');
    expect(res.createdTasks[0].ownerId).toBe('user-michal');
    expect(res.createdTasks[0].title).toBe('Take vitamins');
    expect(res.createdTasks[0].scheduledDate).toBe('2026-12-01');
    expect(res.createdTasks[0].recurrence).toEqual(dailyRule);
    expect(res.createdTasks[0].recurrenceSeriesId).toBe('series-1');
  });

  it('edits this and all following occurrences without modifying past completed history', () => {
    const dailyRule = { mode: 'fixed' as const, interval: 1, unit: 'days' as const };
    const weeklyRule = { mode: 'fixed' as const, interval: 1, unit: 'weeks' as const };
    const pastDone = makeSampleTask({
      id: 't-past',
      title: 'Take vitamins',
      status: 'done',
      scheduledDate: '2026-11-29',
      completedAt: '2026-11-29T09:00:00.000Z',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });
    const current = makeSampleTask({
      id: 't-today',
      title: 'Take vitamins',
      status: 'todo',
      scheduledDate: '2026-11-30',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });
    const future = makeSampleTask({
      id: 't-future',
      title: 'Take vitamins',
      status: 'todo',
      scheduledDate: '2026-12-01',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });

    const res = applyRecurringTaskUpdate(
      [pastDone, current, future],
      't-today',
      { title: 'Take multivitamin', scheduledDate: '2026-11-30', recurrence: weeklyRule },
      'following',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 'unused',
      () => 'series-split'
    );

    expect(res.createdTasks).toHaveLength(0);
    expect(res.updatedTasks.map((t) => t.id)).toEqual(['t-today', 't-future']);
    expect(res.updatedTasks[0].recurrenceSeriesId).toBe('series-split');
    expect(res.updatedTasks[1].title).toBe('Take multivitamin');
    expect(res.updatedTasks[1].scheduledDate).toBe('2026-12-01');
    expect(res.updatedTasks[1].recurrence).toEqual(weeklyRule);
    expect(res.updatedTasks[1].recurrenceSeriesId).toBe('series-split');
  });

  it('edits all instances while preserving each peer date, status, and actual bandwidth', () => {
    const dailyRule = { mode: 'fixed' as const, interval: 1, unit: 'days' as const };
    const pastDone = makeSampleTask({
      id: 't-past',
      title: 'Take vitamins',
      status: 'done',
      scheduledDate: '2026-11-29',
      completedAt: '2026-11-29T09:00:00.000Z',
      actualBandwidthPct: 8,
      subtasks: [{ id: 'st-old', title: 'Old step', done: true }],
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });
    const current = makeSampleTask({
      id: 't-today',
      title: 'Take vitamins',
      status: 'todo',
      scheduledDate: '2026-11-30',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-1',
    });

    const res = applyRecurringTaskUpdate(
      [pastDone, current],
      't-today',
      {
        title: 'Take daily vitamins',
        scheduledDate: '2026-12-02',
        subtasks: [{ id: 'st-new', title: 'New step', done: false }],
        recurrence: dailyRule,
      },
      'all',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 'unused',
      () => 'series-1'
    );

    expect(res.updatedTasks).toHaveLength(2);
    const updatedPast = res.updatedTasks.find((t) => t.id === 't-past')!;
    expect(updatedPast.title).toBe('Take daily vitamins');
    expect(updatedPast.scheduledDate).toBe('2026-11-29');
    expect(updatedPast.status).toBe('done');
    expect(updatedPast.actualBandwidthPct).toBe(8);
    expect(updatedPast.subtasks).toEqual([{ id: 'st-old', title: 'Old step', done: true }]);
  });

  it('deletes this occurrence only and spawns next repeat unless a future open peer exists', () => {
    const dailyRule = { mode: 'fixed' as const, interval: 1, unit: 'days' as const };
    const current = makeSampleTask({
      id: 't-today',
      title: 'Water plants',
      status: 'todo',
      scheduledDate: '2026-11-30',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-2',
    });

    const resSpawn = applyRecurringTaskDelete(
      [current],
      't-today',
      'this',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 't-next',
      () => 'series-2'
    );
    expect(resSpawn.deletedTasks.map((t) => t.id)).toEqual(['t-today']);
    expect(resSpawn.createdTasks).toHaveLength(1);
    expect(resSpawn.createdTasks[0].id).toBe('task-series-2_2026-12-01');
    expect(resSpawn.createdTasks[0].scheduledDate).toBe('2026-12-01');

    const futureOpen = makeSampleTask({
      id: 't-future',
      title: 'Water plants',
      status: 'todo',
      scheduledDate: '2026-12-01',
      recurrence: dailyRule,
      recurrenceSeriesId: 'series-2',
    });
    const resNoDup = applyRecurringTaskDelete(
      [current, futureOpen],
      't-today',
      'this',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 't-dup',
      () => 'series-2'
    );
    expect(resNoDup.deletedTasks.map((t) => t.id)).toEqual(['t-today']);
    expect(resNoDup.createdTasks).toHaveLength(0);
  });

  it('deletes following or all instances cleanly and matches legacy series without seriesId', () => {
    const dailyRule = { mode: 'fixed' as const, interval: 1, unit: 'days' as const };
    const pastDone = makeSampleTask({
      id: 't-1',
      title: 'Stretch',
      status: 'done',
      scheduledDate: '2026-11-29',
      recurrence: dailyRule,
      recurrenceSeriesId: null,
    });
    const current = makeSampleTask({
      id: 't-2',
      title: 'Stretch',
      status: 'todo',
      scheduledDate: '2026-11-30',
      recurrence: dailyRule,
      recurrenceSeriesId: null,
    });
    const future = makeSampleTask({
      id: 't-3',
      title: 'Stretch',
      status: 'todo',
      scheduledDate: '2026-12-01',
      recurrence: dailyRule,
      recurrenceSeriesId: null,
    });

    expect(isSameRecurrenceSeries(pastDone, current)).toBe(true);

    const followingRes = applyRecurringTaskDelete(
      [pastDone, current, future],
      't-2',
      'following',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 'unused',
      () => 'series-x'
    );
    expect(followingRes.deletedTasks.map((t) => t.id)).toEqual(['t-2', 't-3']);
    expect(followingRes.createdTasks).toHaveLength(0);

    const allRes = applyRecurringTaskDelete(
      [pastDone, current, future],
      't-2',
      'all',
      'user-eli',
      '2026-11-30',
      '2026-11-30T10:00:00.000Z',
      () => 'unused',
      () => 'series-x'
    );
    expect(allRes.deletedTasks.map((t) => t.id)).toEqual(['t-2', 't-1', 't-3']);
    expect(allRes.createdTasks).toHaveLength(0);
  });

  it('clears date/time when moving a task to Someday and clears isSomeday when scheduling a date', () => {
    const scheduled = makeSampleTask({
      assigneeId: 'user-eli',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-12-03',
      scheduledTime: '14:00',
      isSomeday: false,
    });

    const parked = applyTaskUpdate(
      scheduled,
      { isSomeday: true },
      'user-eli',
      '2026-12-03T10:00:00.000Z'
    );
    expect(parked.updated.isSomeday).toBe(true);
    expect(parked.updated.scheduledDate).toBeNull();
    expect(parked.updated.scheduledTime).toBeNull();

    const promoted = applyTaskUpdate(
      parked.updated,
      { scheduledDate: '2026-12-04' },
      'user-eli',
      '2026-12-03T11:00:00.000Z'
    );
    expect(promoted.updated.isSomeday).toBe(false);
    expect(promoted.updated.scheduledDate).toBe('2026-12-04');
  });
});

describe('rolloverExpiredRecurringTasks (auto-archive on recurrence date)', () => {
  it('archives a missed daily task once its next recurrence date arrives and spawns today', () => {
    const yesterdayDaily = makeSampleTask({
      id: 'task-daily-1',
      ownerId: 'user-alex',
      assigneeId: 'user-alex',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-12-10',
      recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
    });
    const res = rolloverExpiredRecurringTasks(
      [yesterdayDaily],
      '2026-12-11',
      '2026-12-11T08:00:00.000Z',
      'user-alex'
    );
    expect(res.archivedTasks).toHaveLength(1);
    expect(res.archivedTasks[0].archived).toBe(true);
    expect(res.archivedTasks[0].scheduledDate).toBe('2026-12-10');
    expect(res.spawnedTasks).toHaveLength(1);
    expect(res.spawnedTasks[0].id).toBe('task-task-daily-1_2026-12-11');
    expect(res.spawnedTasks[0].scheduledDate).toBe('2026-12-11');
    expect(res.spawnedTasks[0].archived).toBe(false);
  });

  it('keeps a missed weekly task visible in Overdue until its next recurrence date arrives', () => {
    const mondayWeekly = makeSampleTask({
      id: 'task-weekly-1',
      ownerId: 'user-alex',
      assigneeId: 'user-alex',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-12-07',
      recurrence: { mode: 'fixed', interval: 1, unit: 'weeks' },
    });
    // Wednesday: next recurrence is 2026-12-14 -> NOT archived yet
    const midWeek = rolloverExpiredRecurringTasks(
      [mondayWeekly],
      '2026-12-09',
      '2026-12-09T08:00:00.000Z',
      'user-alex'
    );
    expect(midWeek.archivedTasks).toHaveLength(0);
    expect(midWeek.spawnedTasks).toHaveLength(0);

    // Next Monday (2026-12-14): archives 2026-12-07 and spawns 2026-12-14
    const nextMon = rolloverExpiredRecurringTasks(
      [mondayWeekly],
      '2026-12-14',
      '2026-12-14T08:00:00.000Z',
      'user-alex'
    );
    expect(nextMon.archivedTasks).toHaveLength(1);
    expect(nextMon.spawnedTasks).toHaveLength(1);
    expect(nextMon.spawnedTasks[0].scheduledDate).toBe('2026-12-14');
  });

  it('skips intermediate missed cycles and avoids duplicating an existing current occurrence', () => {
    const oldDaily = makeSampleTask({
      id: 'task-daily-old',
      recurrenceSeriesId: 'series-1',
      ownerId: 'user-alex',
      assigneeId: 'user-alex',
      assignmentStatus: 'accepted',
      scheduledDate: '2026-12-07',
      recurrence: { mode: 'fixed', interval: 1, unit: 'days' },
    });
    const res = rolloverExpiredRecurringTasks(
      [oldDaily],
      '2026-12-11',
      '2026-12-11T08:00:00.000Z',
      'user-alex'
    );
    expect(res.archivedTasks).toHaveLength(1);
    expect(res.spawnedTasks).toHaveLength(1);
    expect(res.spawnedTasks[0].scheduledDate).toBe('2026-12-11');

    // Re-running with today's occurrence already present only archives oldDaily without duplicating
    const rerun = rolloverExpiredRecurringTasks(
      [oldDaily, res.spawnedTasks[0]],
      '2026-12-11',
      '2026-12-11T09:00:00.000Z',
      'user-alex'
    );
    expect(rerun.archivedTasks).toHaveLength(1);
    expect(rerun.spawnedTasks).toHaveLength(0);
  });
});
