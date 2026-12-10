import { describe, expect, it } from 'vitest';
import { buildWorkspaceExportCsv, escapeCsvCell } from './dataExport';
import { DEFAULT_BANDWIDTH_SETTINGS } from './bandwidth';
import { Note, Tag, Task, TaskList, UserProfile } from '../types/models';
import { normalizeNote, normalizeTask, normalizeUserProfile } from './normalize';

describe('dataExport', () => {
  it('escapes commas, quotes, newlines, and neutralizes CSV formula prefixes', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell('hello, world')).toBe('"hello, world"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-2+3')).toBe("'-2+3");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });

  it('exports tasks and notes with resolved lists, tags, assignees, and custom fields', () => {
    const member: UserProfile = normalizeUserProfile({
      uid: 'u1',
      displayName: 'Alex',
      email: 'alex@example.com',
    });
    const list: TaskList = {
      id: 'l1',
      householdId: 'h1',
      name: 'Home, Fixes',
      icon: 'home',
      color: '#1a73e8',
      isPrivate: false,
      ownerId: 'u1',
      defaultSort: 'time_asc',
      defaultGroup: 'none',
      order: 0,
    };
    const tag: Tag = {
      id: 'tag1',
      householdId: 'h1',
      name: 'urgent',
      color: '#d93025',
    };
    const openTask: Task = normalizeTask({
      id: 't1',
      title: 'Fix "leaky" pipe',
      notes: 'Under sink',
      listId: 'l1',
      ownerId: 'u1',
      assigneeId: 'u1',
      status: 'todo',
      priority: 'high',
      scheduledDate: '2026-12-09',
      scheduledTime: '09:30',
      durationMinutes: 30,
      complexity: 'medium',
      tagIds: ['tag1'],
      subtasks: [{ id: 's1', title: 'Buy wrench', done: true }],
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    const doneTask: Task = normalizeTask({
      id: 't2',
      title: 'Old finished task',
      listId: 'l1',
      ownerId: 'u1',
      assigneeId: 'u1',
      status: 'done',
      completedAt: '2026-12-08T15:00:00.000Z',
    });
    const note: Note = normalizeNote({
      id: 'n1',
      title: 'Wi-Fi Info',
      content: 'Guest network',
      ownerId: 'u1',
      pinned: true,
      customFields: [{ id: 'cf1', label: 'Password', type: 'secret', value: 'hunter2', masked: true }],
      checklist: [{ id: 'cl1', text: 'Share with guests', done: false }],
    });

    const full = buildWorkspaceExportCsv({
      tasks: [openTask, doneTask],
      notes: [note],
      lists: [list],
      tags: [tag],
      members: [member],
      bandwidthSettings: DEFAULT_BANDWIDTH_SETTINGS,
      includeCompletedTasks: true,
    });

    expect(full.taskCount).toBe(2);
    expect(full.noteCount).toBe(1);
    expect(full.csv.startsWith('\uFEFFType,ID,Title,')).toBe(true);
    expect(full.csv).toContain('"Fix ""leaky"" pipe"');
    expect(full.csv).toContain('"Home, Fixes"');
    expect(full.csv).toContain('[x] Buy wrench');
    expect(full.csv).toContain('Password: hunter2');
    expect(full.csv).toContain('[ ] Share with guests');
    expect(full.csv).toContain('Old finished task');

    const openOnly = buildWorkspaceExportCsv({
      tasks: [openTask, doneTask],
      notes: [note],
      lists: [list],
      tags: [tag],
      members: [member],
      bandwidthSettings: DEFAULT_BANDWIDTH_SETTINGS,
      includeCompletedTasks: false,
    });
    expect(openOnly.taskCount).toBe(1);
    expect(openOnly.csv).not.toContain('Old finished task');
  });
});
