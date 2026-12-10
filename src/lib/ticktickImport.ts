import {
  ComplexityLevel,
  NoteChecklistItem,
  RecurrenceRule,
  RecurrenceUnit,
  Subtask,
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
  complexity: ComplexityLevel | null;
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
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i
  );
  if (offsetMatch) {
    const normalizedOffset = offsetMatch[4].toUpperCase() === 'Z'
      ? 'Z'
      : offsetMatch[4].includes(':')
        ? offsetMatch[4]
        : `${offsetMatch[4].slice(0, 3)}:${offsetMatch[4].slice(3)}`;
    const iso = `${offsetMatch[1]}T${offsetMatch[2]}:${offsetMatch[3] || '00'}${normalizedOffset}`;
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

  // Fallback for floating/offset-less dates like "2026-11-28 09:00:00" or "2026-11-28"
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!match) return { date: null, time: null };
  const date = match[1];
  const time = !isAllDay && match[2] ? match[2] : null;
  return { date, time };
}

function mapTickTickPriority(raw: string): ComplexityLevel | null {
  const num = Number(raw);
  if (num === 5) return 'high';
  if (num === 3) return 'medium';
  if (num === 1) return 'low';
  return null;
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
 * Parses a TickTick CSV backup export into structured Lists, Tags, Tasks (with subtasks), and Notes.
 */
export function parseTickTickCsv(
  csvText: string,
  options: TickTickImportOptions = { includeCompleted: false, mapPriorityToComplexity: true }
): TickTickImportPreview {
  const rows = parseCsvRows(csvText);
  const warnings: string[] = [];

  // TickTick backups start with 4-7 metadata lines before the actual header row
  const headerIndex = rows.findIndex(
    (r) =>
      r.some((c) => c.trim().toLowerCase() === 'title') &&
      r.some((c) => c.trim().toLowerCase() === 'list name' || c.trim().toLowerCase() === 'status')
  );

  if (headerIndex === -1) {
    return {
      listNames: [],
      tagNames: [],
      tasks: [],
      notes: [],
      skippedCompletedCount: 0,
      warnings: ['Could not locate the TickTick CSV header row (expected "List Name" and "Title" columns).'],
    };
  }

  const headers = rows[headerIndex].map((h) => h.trim().toLowerCase());
  const col = (row: string[], name: string): string => {
    const idx = headers.indexOf(name.toLowerCase());
    return idx >= 0 && idx < row.length ? (row[idx] || '').trim() : '';
  };

  const listSet = new Set<string>();
  const tagSet = new Set<string>();
  const rawTasks: ParsedTickTickTask[] = [];
  const notes: ParsedTickTickNote[] = [];
  let skippedCompletedCount = 0;

  for (let i = headerIndex + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.every((c) => !c.trim())) continue;

    const title = col(row, 'title');
    if (!title) continue;

    const kind = col(row, 'kind').toUpperCase();
    const statusNum = Number(col(row, 'status') || '0');
    const isCompleted = statusNum === 1 || statusNum === 2;

    if (isCompleted && !options.includeCompleted && kind !== 'NOTE') {
      skippedCompletedCount += 1;
      continue;
    }

    const rawTags = col(row, 'tags');
    const tags = rawTags
      ? rawTags
          .split(/[,;]+/)
          .map((t) => t.replace(/^#/, '').trim())
          .filter(Boolean)
      : [];
    tags.forEach((t) => tagSet.add(t));

    const content = col(row, 'content');
    const isChecklist = col(row, 'is check list').toUpperCase() === 'Y' || kind === 'CHECKLIST';
    const tickTickId = col(row, 'taskid') || `tt-row-${i}`;
    const parentId = col(row, 'parentid');

    if (kind === 'NOTE') {
      const parsedList = isChecklist ? parseChecklistContent(content) : { plainNotes: content, items: [] };
      notes.push({
        tickTickId,
        title,
        content: parsedList.plainNotes,
        checklist: parsedList.items.map((it, idx) => ({
          id: `tt-nc-${i}-${idx}`,
          text: it.text,
          done: it.done,
        })),
        tags,
      });
      continue;
    }

    const listName = col(row, 'list name') || 'Inbox (TickTick)';
    listSet.add(listName);

    const isAllDay = col(row, 'is all day').toLowerCase() === 'true';
    const rowTimeZone = col(row, 'timezone');
    const dueParsed = parseTickTickDate(
      col(row, 'due date') || col(row, 'start date'),
      isAllDay,
      rowTimeZone
    );
    const parsedCheck = isChecklist ? parseChecklistContent(content) : { plainNotes: content, items: [] };
    const subtasks: Subtask[] = parsedCheck.items.map((it, idx) => ({
      id: `tt-st-${i}-${idx}`,
      title: it.text,
      done: it.done,
    }));

    rawTasks.push({
      tickTickId,
      parentId,
      listName,
      title,
      notes: parsedCheck.plainNotes,
      tags,
      subtasks,
      status: isCompleted ? 'done' : 'todo',
      scheduledDate: dueParsed.date,
      scheduledTime: dueParsed.time,
      complexity: options.mapPriorityToComplexity ? mapTickTickPriority(col(row, 'priority')) : null,
      recurrence: parseTickTickRecurrence(col(row, 'repeat')),
      completedAt: isCompleted ? col(row, 'completed time') || new Date().toISOString() : null,
      createdAt: col(row, 'created time') || null,
    });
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
    listNames: Array.from(listSet),
    tagNames: Array.from(tagSet),
    tasks: topLevelTasks,
    notes,
    skippedCompletedCount,
    warnings,
  };
}
