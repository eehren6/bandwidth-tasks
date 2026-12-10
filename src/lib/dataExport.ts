import { BandwidthSettings, Note, Tag, Task, TaskList, UserProfile } from '../types/models';
import { getEffectiveTaskBandwidth } from './bandwidth';
import { formatRecurrenceSummary } from './recurrence';
import { getTaskPriority } from './taskSorting';
import { isNativeAndroid, shareAndroidCsvFile } from './androidBridge';

export const EXPORT_CSV_HEADERS = [
  'Type',
  'ID',
  'Title',
  'Status',
  'List',
  'Assignee',
  'Priority',
  'Scheduled Date',
  'Scheduled Time',
  'Duration (min)',
  'Complexity',
  'Bandwidth %',
  'Someday',
  'Private',
  'Pinned',
  'Tags',
  'Recurrence',
  'Subtasks / Checklist',
  'Custom Fields',
  'Notes / Description',
  'Created At',
  'Updated At',
  'Completed At',
] as const;

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface WorkspaceExportInput {
  tasks: Task[];
  notes: Note[];
  lists: TaskList[];
  tags: Tag[];
  members: UserProfile[];
  bandwidthSettings: BandwidthSettings;
  includeCompletedTasks?: boolean;
}

export interface WorkspaceExportResult {
  csv: string;
  taskCount: number;
  noteCount: number;
}

/**
 * Generates an RFC 4180 CSV containing all visible tasks and notes in the workspace.
 */
export function buildWorkspaceExportCsv(input: WorkspaceExportInput): WorkspaceExportResult {
  const {
    tasks,
    notes,
    lists,
    tags,
    members,
    bandwidthSettings,
    includeCompletedTasks = true,
  } = input;

  const listById = new Map(lists.map((l) => [l.id, l.name]));
  const tagById = new Map(tags.map((t) => [t.id, t.name]));
  const memberById = new Map(members.map((m) => [m.uid, m.displayName || m.email || m.uid]));

  const rows: string[][] = [[...EXPORT_CSV_HEADERS]];

  const filteredTasks = includeCompletedTasks
    ? tasks
    : tasks.filter((t) => t.status !== 'done');

  for (const task of filteredTasks) {
    const tagNames = (task.tagIds || [])
      .map((id) => tagById.get(id))
      .filter((name): name is string => Boolean(name))
      .join(', ');

    const subtaskSummary = (task.subtasks || [])
      .map((st) => `${st.done ? '[x]' : '[ ]'} ${st.title}`)
      .join(' | ');

    const bwPct =
      task.status === 'done' && task.actualBandwidthPct !== null
        ? task.actualBandwidthPct
        : getEffectiveTaskBandwidth(task, bandwidthSettings);

    rows.push([
      'Task',
      task.id,
      task.title,
      task.status,
      listById.get(task.listId) || task.listId || '',
      memberById.get(task.assigneeId) || task.assigneeId || '',
      getTaskPriority(task),
      task.scheduledDate || '',
      task.scheduledTime || '',
      task.durationMinutes !== null ? String(task.durationMinutes) : '',
      task.complexity || '',
      String(bwPct),
      task.isSomeday ? 'Yes' : 'No',
      task.isPrivate ? 'Yes' : 'No',
      '',
      tagNames,
      task.recurrence ? formatRecurrenceSummary(task.recurrence) : '',
      subtaskSummary,
      '',
      task.notes || '',
      task.createdAt || '',
      task.updatedAt || '',
      task.completedAt || '',
    ]);
  }

  for (const note of notes) {
    const tagNames = (note.tagIds || [])
      .map((id) => tagById.get(id))
      .filter((name): name is string => Boolean(name))
      .join(', ');

    const checklistSummary = (note.checklist || [])
      .map((item) => `${item.done ? '[x]' : '[ ]'} ${item.text}`)
      .join(' | ');

    const customFieldsSummary = (note.customFields || [])
      .map((f) => `${f.label || f.type}: ${f.value}`)
      .join(' | ');

    const assignedNames = (note.assignedUserIds || [])
      .map((uid) => memberById.get(uid) || uid)
      .join(', ');

    rows.push([
      'Note',
      note.id,
      note.title,
      '',
      '',
      assignedNames || memberById.get(note.ownerId) || '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      note.isPrivate ? 'Yes' : 'No',
      note.pinned ? 'Yes' : 'No',
      tagNames,
      '',
      checklistSummary,
      customFieldsSummary,
      note.content || '',
      note.createdAt || '',
      note.updatedAt || '',
      '',
    ]);
  }

  // UTF-8 BOM helps Excel open unicode characters (emoji, checkmarks) cleanly
  const csvBody = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
  return {
    csv: `\uFEFF${csvBody}`,
    taskCount: filteredTasks.length,
    noteCount: notes.length,
  };
}

/**
 * Triggers a CSV file download on Web/Desktop or opens the Android share/save sheet on native Android.
 */
export async function exportCsvFile(filename: string, csvContent: string): Promise<'android' | 'web'> {
  if (isNativeAndroid()) {
    const ok = await shareAndroidCsvFile(filename, csvContent);
    if (ok) return 'android';
  }

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'web';
}
