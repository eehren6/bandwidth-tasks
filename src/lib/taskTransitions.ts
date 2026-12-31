import { RecurrenceEditScope, RecurrenceRule, Task, TaskReminder } from '../types/models';
import { getNextOccurrenceDate } from './recurrence';

/**
 * Deterministic ID for a spawned recurring occurrence so complete -> reopen -> complete
 * and concurrent multi-device completions converge on the same document instead of duplicating.
 */
export function buildRecurringOccurrenceId(seriesId: string, nextDate: string): string {
  const safeSeries = seriesId.replace(/[^a-zA-Z0-9_-]/g, '');
  return `task-${safeSeries}_${nextDate}`;
}

/**
 * Shifts task reminders forward by the day delta between `fromDateStr` and `toDateStr`,
 * resetting `sent` to `false` and assigning fresh IDs for the next occurrence.
 */
export function shiftRemindersForNextOccurrence(
  reminders: TaskReminder[] | undefined,
  fromDateStr: string,
  toDateStr: string
): TaskReminder[] {
  if (!Array.isArray(reminders) || reminders.length === 0) return [];
  const fromMs = Date.parse(`${fromDateStr}T00:00:00Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00Z`);
  const deltaMs = !Number.isNaN(fromMs) && !Number.isNaN(toMs) ? toMs - fromMs : 0;

  return reminders.map((rem, idx) => {
    const baseTriggerMs = Date.parse(rem.triggerAt);
    const shiftedTriggerAt =
      !Number.isNaN(baseTriggerMs) && deltaMs !== 0
        ? new Date(baseTriggerMs + deltaMs).toISOString()
        : rem.triggerAt;
    return {
      ...rem,
      id: `rem-${toDateStr}-${idx}-${rem.id.slice(-6)}`,
      triggerAt: shiftedTriggerAt,
      sent: false,
    };
  });
}

function withAnchorDay(rule: RecurrenceRule, baseDateStr: string): RecurrenceRule {
  if (rule.mode !== 'fixed') return rule;
  if (rule.unit !== 'months' && rule.unit !== 'years') return rule;
  if (rule.anchorDay !== undefined) return rule;
  const parsedDay = Number(baseDateStr.slice(8, 10));
  if (!Number.isFinite(parsedDay) || parsedDay < 1 || parsedDay > 31) return rule;
  return { ...rule, anchorDay: parsedDay };
}

/**
 * Pure state-transition helpers for Task updates, assignment accept/decline/undo,
 * and completion / recurring task spawning. Kept side-effect-free for unit testing.
 */

export function applyTaskUpdate(
  existing: Task,
  patch: Partial<Task>,
  currentUserUid: string,
  nowIso: string
): { updated: Task; reassignedToOther: boolean; nextAssignee: string } {
  const nextAssignee = patch.assigneeId ?? existing.assigneeId;
  const isDeclineAction = patch.assignmentStatus === 'declined';
  const reassignedToOther =
    !isDeclineAction &&
    patch.assigneeId !== undefined &&
    patch.assigneeId !== existing.assigneeId &&
    patch.assigneeId !== currentUserUid;

  const assignmentPatch: Partial<Task> = reassignedToOther
    ? {
        isPrivate: false,
        assignmentStatus: 'pending',
        assignedByUid: currentUserUid,
        declinedByUid: null,
        declineReason: null,
      }
    : patch.assignmentStatus === undefined &&
      nextAssignee === currentUserUid &&
      patch.assigneeId === currentUserUid &&
      existing.assignmentStatus === 'declined'
    ? { assignmentStatus: 'accepted', declineReason: null, declinedByUid: null }
    : {};

  const somedayPatch: Partial<Task> =
    patch.isSomeday === true
      ? { isSomeday: true, scheduledDate: null, scheduledTime: null }
      : typeof patch.scheduledDate === 'string' &&
          patch.scheduledDate.length > 0 &&
          patch.isSomeday === undefined
        ? { isSomeday: false }
        : {};

  const updated: Task = {
    ...existing,
    ...patch,
    ...somedayPatch,
    ...assignmentPatch,
    updatedAt: nowIso,
  };

  return { updated, reassignedToOther, nextAssignee };
}

export function buildAcceptedTaskPatch(
  target: Task,
  currentUserUid: string,
  keepAssignerAsWatcher = false
): { patch: Partial<Task>; addedWatcherUid: string | null } {
  const senderUid = target.assignedByUid || target.ownerId;
  const existingWatchers = target.watcherUids || [];
  const shouldWatch = Boolean(keepAssignerAsWatcher && senderUid && senderUid !== currentUserUid);
  const nextWatchers = shouldWatch
    ? Array.from(new Set([...existingWatchers, senderUid]))
    : existingWatchers;

  return {
    patch: {
      assignmentStatus: 'accepted',
      declineReason: null,
      watcherUids: nextWatchers,
    },
    addedWatcherUid: shouldWatch ? senderUid : null,
  };
}

export function buildDeclinedTaskPatch(
  target: Task,
  currentUserUid: string,
  currentUserDisplayName: string,
  reason?: string
): {
  patch: Partial<Task>;
  undoPatch: Partial<Task>;
  returnToUid: string;
} {
  const returnToUid = target.assignedByUid || target.ownerId;
  const prevAssigneeId = target.assigneeId;
  const prevAssignedByUid = target.assignedByUid;

  return {
    returnToUid,
    patch: {
      assignmentStatus: 'declined',
      assigneeId: returnToUid,
      declinedByUid: currentUserUid,
      declineReason: reason?.trim() || `Declined by ${currentUserDisplayName}`,
    },
    undoPatch: {
      assignmentStatus: 'pending',
      assigneeId: prevAssigneeId,
      assignedByUid: prevAssignedByUid ?? returnToUid,
      declinedByUid: null,
      declineReason: null,
    },
  };
}

export function completeOrReopenTask(
  target: Task,
  todayStr: string,
  nowIso: string,
  makeNextId: () => string,
  currentUserUid?: string
): {
  completedTask?: Task;
  nextRecurringTask?: Task | null;
  reopenPatch?: Partial<Task>;
} {
  if (target.status !== 'todo') {
    return {
      reopenPatch: {
        status: 'todo',
        completedAt: null,
        clearedFromTodayAt: null,
        actualBandwidthPct: null,
      },
    };
  }

  const seriesId = target.recurrenceSeriesId || (target.recurrence ? target.id : null);
  const completerUid = currentUserUid || target.ownerId;
  const shouldAcceptOnComplete = Boolean(target.assigneeId && completerUid === target.assigneeId);

  const completedTask: Task = {
    ...target,
    ...(seriesId ? { recurrenceSeriesId: seriesId } : {}),
    status: 'done',
    ...(shouldAcceptOnComplete ? { assignmentStatus: 'accepted' as const } : {}),
    completedAt: nowIso,
    updatedAt: nowIso,
  };

  let nextRecurringTask: Task | null = null;
  if (target.recurrence) {
    const baseDateStr = target.scheduledDate || todayStr;
    const anchoredRule = withAnchorDay(target.recurrence, baseDateStr);
    const nextDate = getNextOccurrenceDate(target.scheduledDate, todayStr, anchoredRule);
    if (nextDate) {
      const creatorUid = currentUserUid || target.ownerId;
      const occurrenceId = seriesId ? buildRecurringOccurrenceId(seriesId, nextDate) : makeNextId();
      const isForOther = Boolean(target.assigneeId && target.assigneeId !== creatorUid);
      nextRecurringTask = {
        ...target,
        id: occurrenceId,
        ownerId: creatorUid,
        recurrence: anchoredRule,
        recurrenceSeriesId: seriesId,
        status: 'todo',
        assignmentStatus: isForOther ? 'pending' : 'accepted',
        assignedByUid: isForOther ? creatorUid : null,
        scheduledDate: nextDate,
        subtasks: target.subtasks.map((st) => ({ ...st, done: false })),
        reminders: shiftRemindersForNextOccurrence(target.reminders, baseDateStr, nextDate),
        actualBandwidthPct: null,
        completedAt: null,
        clearedFromTodayAt: null,
        googleCalendarEventId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }
  }

  return { completedTask, nextRecurringTask };
}

/**
 * Determines whether two task instances belong to the same repeating task series.
 * Matches on `recurrenceSeriesId` when present, with a conservative fallback for
 * legacy repeating tasks created before `recurrenceSeriesId` existed.
 */
export function isSameRecurrenceSeries(a: Task, b: Task): boolean {
  if (a.id === b.id) return true;
  if (a.recurrenceSeriesId && b.recurrenceSeriesId) {
    return a.recurrenceSeriesId === b.recurrenceSeriesId;
  }
  if (a.recurrenceSeriesId || b.recurrenceSeriesId) {
    return false;
  }
  return Boolean(
    a.recurrence &&
      b.recurrence &&
      a.householdId === b.householdId &&
      a.ownerId === b.ownerId &&
      a.assigneeId === b.assigneeId &&
      a.listId === b.listId &&
      a.title === b.title
  );
}

function isFollowingOccurrence(candidate: Task, target: Task): boolean {
  if (candidate.id === target.id) return false;
  if (target.scheduledDate && candidate.scheduledDate) {
    if (candidate.scheduledDate > target.scheduledDate) return true;
    if (candidate.scheduledDate === target.scheduledDate) {
      return candidate.status === 'todo' && candidate.createdAt >= target.createdAt;
    }
    return false;
  }
  return candidate.status === 'todo' && candidate.createdAt >= target.createdAt;
}

function buildSpawnedNextOccurrence(
  source: Task,
  todayStr: string,
  nowIso: string,
  currentUserUid: string,
  makeNextId: () => string,
  seriesId: string
): Task | null {
  if (!source.recurrence) return null;
  const anchorDate = source.scheduledDate || todayStr;
  const anchoredRule = withAnchorDay(source.recurrence, anchorDate);
  const nextDate = getNextOccurrenceDate(source.scheduledDate, anchorDate, anchoredRule);
  if (!nextDate) return null;

  const isForOther = Boolean(source.assigneeId && source.assigneeId !== currentUserUid);
  return {
    ...source,
    id: seriesId ? buildRecurringOccurrenceId(seriesId, nextDate) : makeNextId(),
    ownerId: currentUserUid,
    recurrence: anchoredRule,
    recurrenceSeriesId: seriesId,
    status: 'todo',
    assignmentStatus: isForOther ? 'pending' : 'accepted',
    assignedByUid: isForOther ? currentUserUid : null,
    scheduledDate: nextDate,
    subtasks: source.subtasks.map((st) => ({ ...st, done: false })),
    reminders: shiftRemindersForNextOccurrence(source.reminders, anchorDate, nextDate),
    actualBandwidthPct: null,
    completedAt: null,
    clearedFromTodayAt: null,
    googleCalendarEventId: null,
    updatedByUid: currentUserUid,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function buildSeriesTemplatePatch(
  patch: Partial<Task>,
  peer: Task,
  nextSeriesId: string | null
): Partial<Task> {
  const {
    id: _id,
    scheduledDate: _scheduledDate,
    status: _status,
    completedAt: _completedAt,
    clearedFromTodayAt: _clearedFromTodayAt,
    actualBandwidthPct: _actualBandwidthPct,
    googleCalendarEventId: _googleCalendarEventId,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    subtasks,
    ...sharedFields
  } = patch;

  return {
    ...sharedFields,
    ...(peer.status === 'todo' && subtasks !== undefined ? { subtasks } : {}),
    recurrenceSeriesId: nextSeriesId,
  };
}

export function applyRecurringTaskUpdate(
  allTasks: Task[],
  targetId: string,
  patch: Partial<Task>,
  scope: RecurrenceEditScope,
  currentUserUid: string,
  todayStr: string,
  nowIso: string,
  makeNextId: () => string,
  makeSeriesId: () => string
): {
  updatedTasks: Task[];
  createdTasks: Task[];
  reassignedToOther: boolean;
  nextAssignee: string;
  targetTitle: string;
} {
  const target = allTasks.find((t) => t.id === targetId);
  if (!target) {
    return {
      updatedTasks: [],
      createdTasks: [],
      reassignedToOther: false,
      nextAssignee: '',
      targetTitle: '',
    };
  }

  const seriesId = target.recurrenceSeriesId || makeSeriesId();
  const seriesPeers = allTasks.filter((t) => t.id !== target.id && isSameRecurrenceSeries(t, target));
  const followingPeers = seriesPeers.filter((t) => isFollowingOccurrence(t, target));
  const earlierPeers = seriesPeers.filter((t) => !isFollowingOccurrence(t, target));
  const hasFutureOpenPeer = followingPeers.some((t) => t.status === 'todo');

  if (scope === 'this') {
    const targetRes = applyTaskUpdate(
      target,
      { ...patch, recurrence: null, recurrenceSeriesId: null },
      currentUserUid,
      nowIso
    );
    const createdTasks: Task[] = [];
    if (target.status === 'todo' && target.recurrence && !hasFutureOpenPeer) {
      const nextOccurrence = buildSpawnedNextOccurrence(
        target,
        todayStr,
        nowIso,
        currentUserUid,
        makeNextId,
        seriesId
      );
      if (nextOccurrence) createdTasks.push(nextOccurrence);
    }
    return {
      updatedTasks: [targetRes.updated],
      createdTasks,
      reassignedToOther: targetRes.reassignedToOther,
      nextAssignee: targetRes.nextAssignee,
      targetTitle: targetRes.updated.title,
    };
  }

  const clearingRecurrence = patch.recurrence === null;
  const nextSeriesId = clearingRecurrence
    ? null
    : scope === 'following' && earlierPeers.length > 0
    ? makeSeriesId()
    : seriesId;

  const targetRes = applyTaskUpdate(
    target,
    { ...patch, recurrenceSeriesId: nextSeriesId },
    currentUserUid,
    nowIso
  );

  const peersToUpdate = scope === 'following' ? followingPeers : seriesPeers;
  const updatedPeers = peersToUpdate.map(
    (peer) =>
      applyTaskUpdate(
        peer,
        buildSeriesTemplatePatch(patch, peer, nextSeriesId),
        currentUserUid,
        nowIso
      ).updated
  );

  return {
    updatedTasks: [targetRes.updated, ...updatedPeers],
    createdTasks: [],
    reassignedToOther: targetRes.reassignedToOther,
    nextAssignee: targetRes.nextAssignee,
    targetTitle: targetRes.updated.title,
  };
}

export function applyRecurringTaskDelete(
  allTasks: Task[],
  targetId: string,
  scope: RecurrenceEditScope,
  currentUserUid: string,
  todayStr: string,
  nowIso: string,
  makeNextId: () => string,
  makeSeriesId: () => string
): {
  deletedTasks: Task[];
  updatedTasks: Task[];
  createdTasks: Task[];
} {
  const target = allTasks.find((t) => t.id === targetId);
  if (!target) {
    return { deletedTasks: [], updatedTasks: [], createdTasks: [] };
  }

  const seriesId = target.recurrenceSeriesId || makeSeriesId();
  const seriesPeers = allTasks.filter((t) => t.id !== target.id && isSameRecurrenceSeries(t, target));
  const followingPeers = seriesPeers.filter((t) => isFollowingOccurrence(t, target));
  const earlierPeers = seriesPeers.filter((t) => !isFollowingOccurrence(t, target));
  const hasFutureOpenPeer = followingPeers.some((t) => t.status === 'todo');

  if (scope === 'this') {
    const createdTasks: Task[] = [];
    if (target.status === 'todo' && target.recurrence && !hasFutureOpenPeer) {
      const nextOccurrence = buildSpawnedNextOccurrence(
        target,
        todayStr,
        nowIso,
        currentUserUid,
        makeNextId,
        seriesId
      );
      if (nextOccurrence) createdTasks.push(nextOccurrence);
    }
    return {
      deletedTasks: [target],
      updatedTasks: [],
      createdTasks,
    };
  }

  if (scope === 'following') {
    const updatedTasks = earlierPeers
      .filter((p) => p.status === 'todo' && p.recurrence)
      .map((p) => ({
        ...p,
        recurrence: null,
        updatedByUid: currentUserUid,
        updatedAt: nowIso,
      }));
    return {
      deletedTasks: [target, ...followingPeers],
      updatedTasks,
      createdTasks: [],
    };
  }

  return {
    deletedTasks: [target, ...seriesPeers],
    updatedTasks: [],
    createdTasks: [],
  };
}

/**
 * Auto-archives missed past fixed-schedule recurring tasks once their next recurrence
 * date has arrived (`nextDate <= todayStr`), keeping their original `scheduledDate` intact
 * for past-day Bandwidth/History while spawning the current cycle's occurrence idempotently.
 */
export function rolloverExpiredRecurringTasks(
  allTasks: Task[],
  todayStr: string,
  nowIso: string,
  currentUserUid: string
): {
  archivedTasks: Task[];
  spawnedTasks: Task[];
} {
  const archivedTasks: Task[] = [];
  const spawnedTasks: Task[] = [];
  const existingIds = new Set(allTasks.map((t) => t.id));

  for (const task of allTasks) {
    if (task.status !== 'todo' || task.archived || task.isSomeday) continue;
    if (task.assignmentStatus === 'pending' || task.assignmentStatus === 'declined') continue;
    if (!task.recurrence || task.recurrence.mode !== 'fixed') continue;
    if (!task.scheduledDate || task.scheduledDate >= todayStr) continue;

    // Only auto-archive tasks the current user owns or is assigned to (avoids cross-user write storms)
    if (task.assigneeId !== currentUserUid && task.ownerId !== currentUserUid) continue;

    const anchoredRule = withAnchorDay(task.recurrence, task.scheduledDate);
    const firstNext = getNextOccurrenceDate(task.scheduledDate, todayStr, anchoredRule);
    if (!firstNext || firstNext > todayStr) {
      // Next recurrence date has not arrived yet — keep visible in Overdue until it recurs
      continue;
    }

    const seriesId = task.recurrenceSeriesId || task.id;
    archivedTasks.push({
      ...task,
      archived: true,
      recurrenceSeriesId: seriesId,
      updatedByUid: currentUserUid,
      updatedAt: nowIso,
    });

    // Advance through any intermediate missed cycles so we land on the latest occurrence <= todayStr
    let targetDate = firstNext;
    for (let step = 0; step < 400; step++) {
      const following = getNextOccurrenceDate(targetDate, todayStr, anchoredRule);
      if (!following || following <= targetDate || following > todayStr) break;
      targetDate = following;
    }

    const nextId = buildRecurringOccurrenceId(seriesId, targetDate);
    const alreadyHasCurrentOrFuture = allTasks.some(
      (other) =>
        other.id !== task.id &&
        !other.archived &&
        isSameRecurrenceSeries(other, task) &&
        typeof other.scheduledDate === 'string' &&
        other.scheduledDate >= targetDate
    );

    if (!existingIds.has(nextId) && !alreadyHasCurrentOrFuture) {
      existingIds.add(nextId);
      const isCrossMember = task.assigneeId !== currentUserUid;
      spawnedTasks.push({
        ...task,
        id: nextId,
        ownerId: currentUserUid,
        status: 'todo',
        archived: false,
        scheduledDate: targetDate,
        actualBandwidthPct: null,
        completedAt: null,
        clearedFromTodayAt: null,
        googleCalendarEventId: null,
        googleCalendarSyncedAt: null,
        recurrence: anchoredRule,
        recurrenceSeriesId: seriesId,
        subtasks: task.subtasks.map((s) => ({ ...s, done: false })),
        reminders: shiftRemindersForNextOccurrence(task.reminders, task.scheduledDate, targetDate),
        ...(isCrossMember
          ? {
              assignmentStatus: 'pending' as const,
              assignedByUid: currentUserUid,
              declinedByUid: null,
              declineReason: null,
            }
          : {
              assignmentStatus: 'accepted' as const,
              declinedByUid: null,
              declineReason: null,
            }),
        updatedByUid: currentUserUid,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  return { archivedTasks, spawnedTasks };
}
