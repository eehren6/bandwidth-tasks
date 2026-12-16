import { describe, expect, it } from 'vitest';
import { TaskList } from '../types/models';
import { normalizeTaskListDefaults, resolveListDefaults } from './listDefaults';
import { normalizeTaskList } from './normalize';

const BASE_LIST: TaskList = {
  id: 'list-work',
  householdId: 'hh-1',
  name: 'Work',
  icon: 'work',
  color: '#1a73e8',
  isPrivate: false,
  ownerId: 'u1',
  defaultSort: 'bandwidth_desc',
  defaultGroup: 'none',
  order: 0,
};

const CTX = {
  todayStr: '2026-12-16',
  tomorrowStr: '2026-12-17',
  currentUserUid: 'u1',
  validMemberUids: ['u1', 'u2'],
  validTagIds: ['tag-a', 'tag-b'],
};

describe('normalizeTaskListDefaults', () => {
  it('returns undefined when empty or invalid', () => {
    expect(normalizeTaskListDefaults(undefined)).toBeUndefined();
    expect(normalizeTaskListDefaults({})).toBeUndefined();
    expect(
      normalizeTaskListDefaults({
        complexity: null,
        assigneeId: '   ',
        tagIds: [],
      })
    ).toBeUndefined();
  });

  it('keeps valid fields and deduplicates tags', () => {
    expect(
      normalizeTaskListDefaults({
        complexity: 'high',
        scheduledDateMode: 'tomorrow',
        assigneeId: 'u2',
        tagIds: ['tag-a', 'tag-a', 'tag-b'],
      })
    ).toEqual({
      complexity: 'high',
      scheduledDateMode: 'tomorrow',
      assigneeId: 'u2',
      tagIds: ['tag-a', 'tag-b'],
    });
  });
});

describe('resolveListDefaults', () => {
  it('resolves complexity, schedule mode, assignee, and tags', () => {
    const res = resolveListDefaults(
      {
        ...BASE_LIST,
        defaults: {
          complexity: 'draining',
          scheduledDateMode: 'tomorrow',
          assigneeId: 'u2',
          tagIds: ['tag-a', 'tag-missing'],
        },
      },
      CTX
    );

    expect(res).toEqual({
      hasComplexityDefault: true,
      complexity: 'draining',
      hasScheduleDefault: true,
      scheduledDate: '2026-12-17',
      isSomeday: false,
      hasAssigneeDefault: true,
      assigneeId: 'u2',
      hasTagsDefault: true,
      tagIds: ['tag-a'],
    });
  });

  it('maps someday and none schedule modes properly', () => {
    const somedayRes = resolveListDefaults(
      { ...BASE_LIST, defaults: { scheduledDateMode: 'someday' } },
      CTX
    );
    expect(somedayRes.hasScheduleDefault).toBe(true);
    expect(somedayRes.isSomeday).toBe(true);
    expect(somedayRes.scheduledDate).toBe('');

    const noneRes = resolveListDefaults(
      { ...BASE_LIST, defaults: { scheduledDateMode: 'none' } },
      CTX
    );
    expect(noneRes.hasScheduleDefault).toBe(true);
    expect(noneRes.isSomeday).toBe(false);
    expect(noneRes.scheduledDate).toBe('');
  });

  it('forces private lists to assign to currentUserUid and ignores departed members', () => {
    const privateRes = resolveListDefaults(
      { ...BASE_LIST, isPrivate: true, defaults: { assigneeId: 'u2' } },
      CTX
    );
    expect(privateRes.assigneeId).toBe('u1');

    const staleRes = resolveListDefaults(
      { ...BASE_LIST, defaults: { assigneeId: 'departed-user' } },
      CTX
    );
    expect(staleRes.hasAssigneeDefault).toBe(false);
    expect(staleRes.assigneeId).toBeNull();
  });
});

describe('normalizeTaskList', () => {
  it('normalizes missing fields and preserves valid defaults', () => {
    const normalized = normalizeTaskList(
      {
        name: 'Errands',
        defaults: { complexity: 'low', scheduledDateMode: 'none', tagIds: ['tag-b'] },
      },
      'list-errands'
    );
    expect(normalized.id).toBe('list-errands');
    expect(normalized.defaults).toEqual({
      complexity: 'low',
      scheduledDateMode: 'none',
      tagIds: ['tag-b'],
    });
  });
});
