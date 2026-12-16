import {
  ComplexityLevel,
  NoteChecklistItem,
  RecurrenceRule,
  RecurrenceUnit,
  Subtask,
  TaskPriority,
} from '../types/models';

export interface ParsedTickTickTask {
  tickTickId: string;
  parentId: string;
  listName: string;
  title: string;
  notes: string;
  tags: string[];
  subtasks: Subtask[];
  status: 'todo' | 'done';
  scheduledDate: string | null;
  scheduledTime: string | null;
  durationMinutes?: number | null;
  complexity: ComplexityLevel | null;
  priority?: TaskPriority;
  recurrence: RecurrenceRule | null;
  completedAt: string | null;
  createdAt: string | null;
}

export interface ParsedTickTickNote {
  tickTickId: string;
  title: string;
  content: string;
  checklist: NoteChecklistItem[];
  tags: string[];
}

export interface TickTickImportPreview {
  detectedSource?: string;
  listNames: string[];
  tagNames: string[];
  tasks: ParsedTickTickTask[];
  notes: ParsedTickTickNote[];
  skippedCompletedCount: number;
  warnings: string[];
}

export interface TickTickImportOptions {
  includeCompleted: boolean;
  mapPriorityToComplexity: boolean;
}

export type CsvImportPreview = TickTickImportPreview;
export type CsvImportOptions = TickTickImportOptions;

/**
 * RFC-4180 compliant CSV parser supporting multiline quoted values & escaped "".
 */
export function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const RRULE_WEEKDAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

/**
 * Parses TickTick's RRULE string (e.g., "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE,FR")
 * into our RecurrenceRule format.
 */
export function parseTickTickRecurrence(raw: string): RecurrenceRule | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = raw.trim().replace(/^RRULE:/i, '');
  const parts = cleaned.split(';');
  const map: Record<string, string> = {};
  for (const p of parts) {
    const [k, v] = p.split('=');
    if (k && v) map[k.toUpperCase().trim()] = v.trim().toUpperCase();
  }

  const freq = map.FREQ;
  let unit: RecurrenceUnit | null = null;
  if (freq === 'DAILY') unit = 'days';
  else if (freq === 'WEEKLY') unit = 'weeks';
  else if (freq === 'MONTHLY') unit = 'months';
  else if (freq === 'YEARLY') unit = 'years';
  if (!unit) return null;

  const interval = Math.max(1, Number(map.INTERVAL || '1') || 1);
  let weekdays: number[] | undefined;
  if (unit === 'weeks' && map.BYDAY) {
    const days = map.BYDAY.split(',')
      .map((code) => RRULE_WEEKDAY_MAP[code.slice(-2)])
      .filter((n): n is number => n !== undefined);
    if (days.length > 0) weekdays = [...new Set(days)].sort((a, b) => a - b);
  }

  let endDate: string | null = null;
  if (map.UNTIL && /^\d{8}/.test(map.UNTIL)) {
    const u = map.UNTIL;
    endDate = `${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}`;
  }

  return {
    mode: raw.toUpperCase().includes('TT_SKIP') ? 'after_completion' : 'fixed',
    interval,
    unit,
    weekdays,
    endDate,
  };
}

function parseTickTickDate(
  raw: string,
  isAllDay: boolean,
  timezone?: string
): { date: string | null; time: string | null } {
  if (!raw || !raw.trim()) return { date: null, time: null };
  const trimmed = raw.trim();

  // If the string has an explicit timezone offset (e.g. "+0000", "+05:30", "Z"), parse as an instant
  // and format in the row's IANA Timezone column (falling back to local timezone if omitted/invalid).
  const offsetMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i
  );
  if (offsetMatch) {
    const oy = Number(offsetMatch[1]);
    const om = Number(offsetMatch[2]);
    const od = Number(offsetMatch[3]);
    const dateProbe = new Date(Date.UTC(oy, om - 1, od));
    if (
      dateProbe.getUTCFullYear() !== oy ||
      dateProbe.getUTCMonth() !== om - 1 ||
      dateProbe.getUTCDate() !== od
    ) {
      return { date: null, time: null };
    }
    const normalizedOffset = offsetMatch[6].toUpperCase() === 'Z'
      ? 'Z'
      : offsetMatch[6].includes(':')
        ? offsetMatch[6]
        : `${offsetMatch[6].slice(0, 3)}:${offsetMatch[6].slice(3)}`;
    const iso = `${offsetMatch[1]}-${offsetMatch[2]}-${offsetMatch[3]}T${offsetMatch[4]}:${offsetMatch[5] || '00'}${normalizedOffset}`;
    const instant = new Date(iso);
    if (!Number.isNaN(instant.getTime())) {
      const tz = timezone?.trim() || undefined;
      try {
        const parts = new Intl.DateTimeFormat('en-CA', {
          ...(tz ? { timeZone: tz } : {}),
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(instant);
        const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
        const y = get('year');
        const m = get('month');
        const d = get('day');
        const hh = get('hour') === '24' ? '00' : get('hour');
        const mm = get('minute');
        if (y && m && d) {
          return {
            date: `${y}-${m}-${d}`,
            time: isAllDay ? null : `${hh}:${mm}`,
          };
        }
      } catch {
        // Invalid IANA timezone string; fall back to UTC date/time below
      }
    }
  }

  // Fallback for floating/offset-less dates like "2026-11-28 09:00:00", "2026-11-28", or "2026/11/28"
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}:\d{2}))?/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d) {
      const date = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const time = !isAllDay && isoMatch[4] ? isoMatch[4].padStart(5, '0') : null;
      return { date, time };
    }
    return { date: null, time: null };
  }

  // US-style dates like "11/28/2026" (common in Asana/Trello/Excel/Microsoft To Do CSV exports)
  const usMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[T ](\d{1,2}:\d{2}))?/);
  if (usMatch) {
    const m = Number(usMatch[1]);
    const d = Number(usMatch[2]);
    const y = Number(usMatch[3]);
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d) {
      const date = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const time = !isAllDay && usMatch[4] ? usMatch[4].padStart(5, '0') : null;
      return { date, time };
    }
  }

  return { date: null, time: null };
}

function parsePriorityAndComplexity(
  raw: string,
  source: string
): { priority: TaskPriority; complexity: ComplexityLevel | null } {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return { priority: 'none', complexity: null };

  // Text priorities (Bandwidth, Asana, Microsoft To Do, Todoist p1-p4, generic)
  if (cleaned === 'high' || cleaned === 'urgent' || cleaned === 'p1' || cleaned === 'critical') {
    return { priority: 'high', complexity: 'high' };
  }
  if (cleaned === 'medium' || cleaned === 'med' || cleaned === 'normal' || cleaned === 'p2') {
    return { priority: 'medium', complexity: 'medium' };
  }
  if (cleaned === 'low' || cleaned === 'p3') {
    return { priority: 'low', complexity: 'low' };
  }
  if (cleaned === 'none' || cleaned === 'p4' || cleaned === '0') {
    return { priority: 'none', complexity: null };
  }

  const num = Number(cleaned);
  if (Number.isFinite(num)) {
    if (source === 'Todoist') {
      // Todoist CSV exports PRIORITY 1 (highest/p1) to 4 (lowest/p4)
      if (num === 1) return { priority: 'high', complexity: 'high' };
      if (num === 2) return { priority: 'medium', complexity: 'medium' };
      if (num === 3) return { priority: 'low', complexity: 'low' };
      return { priority: 'none', complexity: null };
    }
    // TickTick (5 = high, 3 = medium, 1 = low) & generic numeric scale
    if (num >= 5 || num === 4) return { priority: 'high', complexity: 'high' };
    if (num === 3 || num === 2) return { priority: 'medium', complexity: 'medium' };
    if (num === 1) return { priority: 'low', complexity: 'low' };
  }
  return { priority: 'none', complexity: null };
}

function parseExplicitComplexity(raw: string): ComplexityLevel | null {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'low' || cleaned === 'medium' || cleaned === 'high') {
    return cleaned;
  }
  if (cleaned === 'med') return 'medium';
  if (cleaned === 'heavy' || cleaned === 'extreme') return 'high';
  return null;
}

function parseDurationMinutes(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  const plainNum = Number(cleaned);
  if (Number.isFinite(plainNum) && plainNum > 0 && plainNum <= 720) {
    return Math.round(plainNum);
  }
  const hmMatch = cleaned.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m(?:in)?)?$/);
  if (hmMatch && (hmMatch[1] || hmMatch[2])) {
    const mins = (Number(hmMatch[1] || 0) * 60) + Number(hmMatch[2] || 0);
    if (mins > 0 && mins <= 720) return mins;
  }
  return null;
}

function isRowCompleted(statusRaw: string, completedAtRaw: string): boolean {
  const s = statusRaw.trim().toLowerCase();
  if (s === '1' || s === '2' || s === 'true' || s === 'yes' || s === 'y' || s === 'done' || s === 'completed' || s === 'complete' || s === 'closed' || s === 'checked') {
    return true;
  }
  if (s === '0' || s === 'false' || s === 'no' || s === 'n' || s === 'todo' || s === 'open' || s === 'active' || s === 'incomplete') {
    return false;
  }
  return Boolean(completedAtRaw.trim());
}

const TITLE_HEADERS = ['title', 'task', 'task name', 'name', 'subject', 'card name', 'summary', 'item', 'todo'];
const LIST_HEADERS = ['list name', 'list', 'project', 'projects', 'folder', 'folder name', 'board', 'section', 'section/column', 'category', 'group', 'bucket'];
const NOTES_HEADERS = ['notes / description', 'notes', 'description', 'details', 'body', 'card description', 'memo', 'comment', 'content'];
const STATUS_HEADERS = ['status', 'completed', 'done', 'is completed', 'state', 'checked'];
const DATE_HEADERS = ['due date', 'scheduled date', 'due', 'date', 'start date', 'due at', 'deadline', 'target date'];
const TIME_HEADERS = ['scheduled time', 'due time', 'start time', 'time'];
const TAGS_HEADERS = ['tags', 'labels', 'label', 'tag', 'categories'];
const PRIORITY_HEADERS = ['priority', 'importance', 'urgency'];
const COMPLEXITY_HEADERS = ['complexity', 'energy', 'effort'];
const DURATION_HEADERS = ['duration (min)', 'duration', 'duration_minutes', 'estimate', 'estimated minutes', 'time estimate'];
const REPEAT_HEADERS = ['repeat', 'recurrence', 'rrule', 'recurring'];
const KIND_HEADERS = ['kind', 'type', 'item type'];
const SUBTASKS_HEADERS = ['subtasks / checklist', 'subtasks', 'checklist', 'steps'];
const ID_HEADERS = ['taskid', 'task id', 'id', 'uid'];
const PARENT_ID_HEADERS = ['parentid', 'parent id', 'parent'];
const COMPLETED_AT_HEADERS = ['completed time', 'completed at', 'completed date', 'date completed'];
const CREATED_AT_HEADERS = ['created time', 'created at', 'created date', 'date created'];

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function parseDelimitedSubtasks(raw: string): Array<{ text: string; done: boolean }> {
  if (!raw.trim()) return [];
  return raw
    .split(/\s*\|\s*|\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((part) => ({
      done: /^\[[xX]\]/.test(part),
      text: part.replace(/^\[[xX ]\]\s*/, '').trim(),
    }))
    .filter((item) => Boolean(item.text));
}

function detectCsvSource(headers: string[]): string {
  const set = new Set(headers);
  if (set.has('list name') && (set.has('taskid') || set.has('is check list') || set.has('is all day'))) {
    return 'TickTick';
  }
  if (set.has('type') && set.has('content') && (set.has('indent') || set.has('author'))) {
    return 'Todoist';
  }
  if (set.has('type') && set.has('scheduled date') && set.has('bandwidth %')) {
    return 'Bandwidth';
  }
  if (set.has('task id') && set.has('section/column')) {
    return 'Asana';
  }
  if (set.has('card name') && set.has('list name')) {
    return 'Trello';
  }
  return 'CSV';
}

function parseChecklistContent(content: string): { plainNotes: string; items: { text: string; done: boolean }[] } {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items: { text: string; done: boolean }[] = [];
  const otherLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith('▪') || line.startsWith('[x]') || line.startsWith('[X]')) {
      items.push({ text: line.replace(/^(▪|\[[xX]\])\s*/, '').trim(), done: true });
    } else if (line.startsWith('▫') || line.startsWith('[ ]') || line.startsWith('- ')) {
      items.push({ text: line.replace(/^(▫|\[ \]|-)\s*/, '').trim(), done: false });
    } else {
      otherLines.push(line);
    }
  }

  if (items.length === 0 && lines.length > 0) {
    // If TickTick marked Is Check list = Y without bullets, treat each line as an item
    return { plainNotes: '', items: lines.map((text) => ({ text, done: false })) };
  }

  return { plainNotes: otherLines.join('\n'), items };
}

/**
 * Parses a CSV export from TickTick, Todoist, Bandwidth, Asana, Trello, Microsoft To Do,
 * Google Tasks, or any generic task CSV with matching columns into structured Lists, Tags,
 * Tasks (with subtasks), and Notes.
 */
export function parseTasksCsv(
  csvText: string,
  options: TickTickImportOptions = { includeCompleted: false, mapPriorityToComplexity: true }
): TickTickImportPreview {
  const rows = parseCsvRows(csvText);
  const warnings: string[] = [];

  // Some exports (e.g., TickTick backups) start with 4-7 metadata lines before the actual header row.
  const headerIndex = rows.findIndex((r) => {
    const normalized = r.map((c) => c.trim().toLowerCase());
    const hasTitle = normalized.some((c) => TITLE_HEADERS.includes(c));
    const isTodoistHeader = normalized.includes('type') && normalized.includes('content');
    const hasSecondary = normalized.some(
      (c) =>
        LIST_HEADERS.includes(c) ||
        STATUS_HEADERS.includes(c) ||
        DATE_HEADERS.includes(c) ||
        NOTES_HEADERS.includes(c) ||
        PRIORITY_HEADERS.includes(c) ||
        TAGS_HEADERS.includes(c)
    );
    return (hasTitle && (hasSecondary || normalized.filter(Boolean).length >= 1)) || isTodoistHeader;
  });

  if (headerIndex === -1) {
    return {
      detectedSource: 'CSV',
      listNames: [],
      tagNames: [],
      tasks: [],
      notes: [],
      skippedCompletedCount: 0,
      warnings: [
        'Could not locate a task CSV header row (expected a Title/Task/Name/Content column).',
      ],
    };
  }

  const headers = rows[headerIndex].map((h) => h.trim().toLowerCase());
  const detectedSource = detectCsvSource(headers);
  const useContentAsTitle =
    !headers.some((h) => TITLE_HEADERS.includes(h)) && headers.includes('content');

  const colAny = (row: string[], candidates: string[]): string => {
    for (const name of candidates) {
      const idx = headers.indexOf(name);
      if (idx >= 0 && idx < row.length) {
        const val = (row[idx] || '').trim();
        if (val) return val;
      }
    }
    return '';
  };

  const listSet = new Set<string>();
  const tagSet = new Set<string>();
  const rawTasks: ParsedTickTickTask[] = [];
  const notes: ParsedTickTickNote[] = [];
  let skippedCompletedCount = 0;
  let activeTodoistSection = '';
  let lastParentTaskForIndent: ParsedTickTickTask | null = null;
  const contentHashCounts = new Map<string, number>();

  const nextDeterministicId = (keyParts: string[]): string => {
    const base = fnv1aHex(keyParts.join('|'));
    const count = (contentHashCounts.get(base) || 0) + 1;
    contentHashCounts.set(base, count);
    return `csv-${base}-${count}`;
  };

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !c.trim())) continue;

    const kind = colAny(row, KIND_HEADERS).toUpperCase();
    // Skip Todoist meta rows and capture Todoist section rows as list names
    if (detectedSource === 'Todoist') {
      if (kind === 'META' || kind === 'NOTE') continue;
      if (kind === 'SECTION') {
        const secName = colAny(row, ['content', ...TITLE_HEADERS]);
        if (secName) activeTodoistSection = secName;
        continue;
      }
    }

    const title = useContentAsTitle
      ? colAny(row, ['content'])
      : colAny(row, TITLE_HEADERS);
    if (!title) continue;

    const statusRaw = colAny(row, STATUS_HEADERS);
    const completedAtRaw = colAny(row, COMPLETED_AT_HEADERS);
    const isCompleted = isRowCompleted(statusRaw, completedAtRaw);

    if (isCompleted && !options.includeCompleted && kind !== 'NOTE') {
      skippedCompletedCount += 1;
      continue;
    }

    const rawTags = colAny(row, TAGS_HEADERS);
    const tags = rawTags
      ? rawTags
          .split(/[,;]+/)
          .map((t) => t.replace(/^#/, '').trim())
          .filter(Boolean)
      : [];
    tags.forEach((t) => tagSet.add(t));

    const notesCandidates = useContentAsTitle
      ? NOTES_HEADERS.filter((h) => h !== 'content')
      : NOTES_HEADERS;
    const content = colAny(row, notesCandidates);
    const isChecklist =
      colAny(row, ['is check list']).toUpperCase() === 'Y' || kind === 'CHECKLIST';
    const explicitId = colAny(row, ID_HEADERS);
    const parentId = colAny(row, PARENT_ID_HEADERS);
    const createdAtRaw = colAny(row, CREATED_AT_HEADERS) || null;
    const rawSubtasksCol = colAny(row, SUBTASKS_HEADERS);

    if (kind === 'NOTE') {
      const parsedList = isChecklist
        ? parseChecklistContent(content)
        : { plainNotes: content, items: [] };
      const checklistItems =
        parsedList.items.length > 0 ? parsedList.items : parseDelimitedSubtasks(rawSubtasksCol);
      const noteId =
        explicitId ||
        nextDeterministicId([detectedSource, 'NOTE', title, createdAtRaw || '']);
      notes.push({
        tickTickId: noteId,
        title,
        content: parsedList.plainNotes,
        checklist: checklistItems.map((it, idx) => ({
          id: `csv-nc-${i}-${idx}`,
          text: it.text,
          done: it.done,
        })),
        tags,
      });
      continue;
    }

    const fallbackListName =
      detectedSource === 'TickTick'
        ? 'Inbox (TickTick)'
        : activeTodoistSection || `Inbox (${detectedSource})`;
    const listName = colAny(row, LIST_HEADERS) || fallbackListName;
    listSet.add(listName);

    const isAllDay = colAny(row, ['is all day']).toLowerCase() === 'true';
    const rowTimeZone = colAny(row, ['timezone', 'time zone']);
    const dueParsed = parseTickTickDate(colAny(row, DATE_HEADERS), isAllDay, rowTimeZone);
    const explicitTime = colAny(row, TIME_HEADERS);
    const scheduledTime =
      dueParsed.time ||
      (!isAllDay && /^\d{1,2}:\d{2}/.test(explicitTime)
        ? explicitTime.slice(0, 5).padStart(5, '0')
        : null);

    const parsedCheck = isChecklist
      ? parseChecklistContent(content)
      : { plainNotes: content, items: [] };
    const subtasks: Subtask[] = parsedCheck.items.map((it, idx) => ({
      id: `csv-st-${i}-${idx}`,
      title: it.text,
      done: it.done,
    }));

    // Also parse explicit Subtasks / Checklist column (e.g., Bandwidth CSV export separated by " | ")
    if (rawSubtasksCol && subtasks.length === 0) {
      parseDelimitedSubtasks(rawSubtasksCol).forEach((item, idx) => {
        subtasks.push({ id: `csv-subcol-${i}-${idx}`, title: item.text, done: item.done });
      });
    }

    const { priority, complexity: priorityComplexity } = parsePriorityAndComplexity(
      colAny(row, PRIORITY_HEADERS),
      detectedSource
    );
    const explicitComplexity = parseExplicitComplexity(colAny(row, COMPLEXITY_HEADERS));
    const complexity =
      explicitComplexity ?? (options.mapPriorityToComplexity ? priorityComplexity : null);
    const durationMinutes = parseDurationMinutes(colAny(row, DURATION_HEADERS));

    const tickTickId =
      explicitId ||
      nextDeterministicId([
        detectedSource,
        'TASK',
        listName,
        title,
        dueParsed.date || '',
        createdAtRaw || '',
      ]);

    const taskRecord: ParsedTickTickTask = {
      tickTickId,
      parentId,
      listName,
      title,
      notes: parsedCheck.plainNotes,
      tags,
      subtasks,
      status: isCompleted ? 'done' : 'todo',
      scheduledDate: dueParsed.date,
      scheduledTime,
      durationMinutes,
      complexity,
      priority,
      recurrence: parseTickTickRecurrence(colAny(row, REPEAT_HEADERS)),
      completedAt: isCompleted ? completedAtRaw || new Date().toISOString() : null,
      createdAt: createdAtRaw,
    };

    // Support Todoist INDENT > 1 as subtask of previous top-level task
    const indentNum = Number(colAny(row, ['indent']) || '1');
    if (detectedSource === 'Todoist' && indentNum > 1 && lastParentTaskForIndent) {
      lastParentTaskForIndent.subtasks.push({
        id: `csv-ind-${i}`,
        title: taskRecord.title,
        done: taskRecord.status === 'done',
      });
      continue;
    }

    lastParentTaskForIndent = taskRecord;
    rawTasks.push(taskRecord);
  }

  // Nest child tasks (parentId) as subtasks inside their parent task when present
  const byId = new Map<string, ParsedTickTickTask>();
  rawTasks.forEach((t) => byId.set(t.tickTickId, t));

  const topLevelTasks: ParsedTickTickTask[] = [];
  for (const t of rawTasks) {
    if (t.parentId && byId.has(t.parentId)) {
      const parent = byId.get(t.parentId)!;
      parent.subtasks.push({
        id: `tt-sub-${t.tickTickId}`,
        title: t.title,
        done: t.status === 'done',
      });
    } else {
      topLevelTasks.push(t);
    }
  }

  return {
    detectedSource,
    listNames: Array.from(listSet),
    tagNames: Array.from(tagSet),
    tasks: topLevelTasks,
    notes,
    skippedCompletedCount,
    warnings,
  };
}

/** Backward-compatible alias for parseTasksCsv */
export const parseTickTickCsv = parseTasksCsv;
