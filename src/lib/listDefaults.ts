import {
  ComplexityLevel,
  ListDefaultScheduleMode,
  TaskList,
  TaskListDefaults,
} from '../types/models';

const VALID_COMPLEXITIES = new Set<ComplexityLevel>(['low', 'medium', 'high', 'draining']);
const VALID_SCHEDULE_MODES = new Set<ListDefaultScheduleMode>([
  'today',
  'tomorrow',
  'none',
  'someday',
]);

/**
 * Sanitizes per-list task defaults and returns undefined when no defaults are configured.
 */
export function normalizeTaskListDefaults(
  raw: Partial<TaskListDefaults> | null | undefined
): TaskListDefaults | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  const cleaned: TaskListDefaults = {};

  if (raw.complexity && VALID_COMPLEXITIES.has(raw.complexity)) {
    cleaned.complexity = raw.complexity;
  }

  if (raw.scheduledDateMode && VALID_SCHEDULE_MODES.has(raw.scheduledDateMode)) {
    cleaned.scheduledDateMode = raw.scheduledDateMode;
  }

  if (typeof raw.assigneeId === 'string' && raw.assigneeId.trim()) {
    cleaned.assigneeId = raw.assigneeId.trim();
  }

  if (Array.isArray(raw.tagIds)) {
    const uniqueTags = Array.from(
      new Set(raw.tagIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
    );
    if (uniqueTags.length > 0) {
      cleaned.tagIds = uniqueTags;
    }
  }

  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

export interface ResolvedListDefaults {
  hasComplexityDefault: boolean;
  complexity: ComplexityLevel | null;
  hasScheduleDefault: boolean;
  scheduledDate: string;
  isSomeday: boolean;
  hasAssigneeDefault: boolean;
  assigneeId: string | null;
  hasTagsDefault: boolean;
  tagIds: string[];
}

export interface ResolveListDefaultsContext {
  todayStr: string;
  tomorrowStr: string;
  currentUserUid: string;
  validMemberUids: string[];
  validTagIds: string[];
}

/**
 * Resolves a TaskList's configured defaults into concrete new-task field values,
 * guarding against private lists assigning to other members or stale member/tag IDs.
 */
export function resolveListDefaults(
  list: TaskList | null | undefined,
  ctx: ResolveListDefaultsContext
): ResolvedListDefaults {
  const defaults = normalizeTaskListDefaults(list?.defaults);
  if (!defaults) {
    return {
      hasComplexityDefault: false,
      complexity: null,
      hasScheduleDefault: false,
      scheduledDate: ctx.todayStr,
      isSomeday: false,
      hasAssigneeDefault: false,
      assigneeId: null,
      hasTagsDefault: false,
      tagIds: [],
    };
  }

  const hasComplexityDefault = Boolean(defaults.complexity);
  const complexity = defaults.complexity ?? null;

  let hasScheduleDefault = false;
  let scheduledDate = ctx.todayStr;
  let isSomeday = false;
  if (defaults.scheduledDateMode) {
    hasScheduleDefault = true;
    if (defaults.scheduledDateMode === 'today') {
      scheduledDate = ctx.todayStr;
      isSomeday = false;
    } else if (defaults.scheduledDateMode === 'tomorrow') {
      scheduledDate = ctx.tomorrowStr;
      isSomeday = false;
    } else if (defaults.scheduledDateMode === 'none') {
      scheduledDate = '';
      isSomeday = false;
    } else if (defaults.scheduledDateMode === 'someday') {
      scheduledDate = '';
      isSomeday = true;
    }
  }

  let hasAssigneeDefault = false;
  let assigneeId: string | null = null;
  if (defaults.assigneeId) {
    if (list?.isPrivate) {
      hasAssigneeDefault = true;
      assigneeId = ctx.currentUserUid;
    } else if (ctx.validMemberUids.includes(defaults.assigneeId)) {
      hasAssigneeDefault = true;
      assigneeId = defaults.assigneeId;
    }
  }

  const validTagSet = new Set(ctx.validTagIds);
  const filteredTags = (defaults.tagIds || []).filter((id) => validTagSet.has(id));
  const hasTagsDefault = filteredTags.length > 0;

  return {
    hasComplexityDefault,
    complexity,
    hasScheduleDefault,
    scheduledDate,
    isSomeday,
    hasAssigneeDefault,
    assigneeId,
    hasTagsDefault,
    tagIds: filteredTags,
  };
}

export const LIST_DEFAULT_SCHEDULE_OPTIONS: Array<{
  value: '' | ListDefaultScheduleMode;
  label: string;
}> = [
  { value: '', label: 'App Default (Today)' },
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'none', label: 'No Date (Unscheduled)' },
  { value: 'someday', label: 'Someday' },
];
