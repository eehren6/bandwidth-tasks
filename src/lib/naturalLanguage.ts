import { addDays, addWeeks } from 'date-fns';
import { ComplexityLevel, Tag, TaskPriority, UserProfile } from '../types/models';
import { getTodayString, parseLocalDate, toLocalDateString } from './dateUtils';

export type ParsedTokenKind =
  | 'date'
  | 'time'
  | 'duration'
  | 'complexity'
  | 'priority'
  | 'bandwidth'
  | 'assignee'
  | 'tag';

export interface ParsedToken {
  kind: ParsedTokenKind;
  raw: string;
  label: string;
  start: number;
  end: number;
  value?: string;
}

export interface NaturalTaskParseResult {
  cleanTitle: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  isSomeday: boolean;
  durationMinutes: number | null;
  complexity: ComplexityLevel | null;
  priority: TaskPriority | null;
  bandwidthOverridePct: number | null;
  assigneeId: string | null;
  tagIds: string[];
  tokens: ParsedToken[];
}

const WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  weds: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const COMPLEXITY_KEYWORDS: Record<string, ComplexityLevel> = {
  low: 'low',
  easy: 'low',
  med: 'medium',
  medium: 'medium',
  high: 'high',
  hard: 'high',
  draining: 'draining',
  heavy: 'draining',
};

function overlaps(spans: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

/**
 * Parses natural-language task text into structured date, time, duration,
 * complexity, explicit bandwidth %, @assignee, and #tags, stripping matched
 * tokens from the clean title unless ignored by the user.
 */
export function parseNaturalTaskInput(
  input: string,
  context: {
    todayStr?: string;
    members?: UserProfile[];
    tags?: Tag[];
    ignoredKinds?: Set<ParsedTokenKind>;
  } = {}
): NaturalTaskParseResult {
  const todayStr = context.todayStr || getTodayString();
  const baseDate = parseLocalDate(todayStr);
  const members = context.members || [];
  const tags = context.tags || [];
  const ignored = context.ignoredKinds || new Set<ParsedTokenKind>();

  const tokens: ParsedToken[] = [];
  const spans: Array<{ start: number; end: number }> = [];

  let scheduledDate: string | null = null;
  let scheduledTime: string | null = null;
  let isSomeday = false;
  let durationMinutes: number | null = null;
  let complexity: ComplexityLevel | null = null;
  let priority: TaskPriority | null = null;
  let bandwidthOverridePct: number | null = null;
  let assigneeId: string | null = null;
  const tagIds: string[] = [];

  const claim = (token: ParsedToken): boolean => {
    if (overlaps(spans, token.start, token.end)) return false;
    spans.push({ start: token.start, end: token.end });
    tokens.push(token);
    return true;
  };

  // 1. Explicit Bandwidth percentage (e.g. "25%")
  if (!ignored.has('bandwidth')) {
    const bwMatch = /(?:^|\s)(\d{1,3})%(?=\s|$|[.,!?])/i.exec(input);
    if (bwMatch) {
      const pct = Number(bwMatch[1]);
      if (pct >= 1 && pct <= 200) {
        const start = bwMatch.index + (bwMatch[0].startsWith(' ') ? 1 : 0);
        const end = bwMatch.index + bwMatch[0].length;
        if (claim({ kind: 'bandwidth', raw: bwMatch[0].trim(), label: `${pct}%`, start, end })) {
          bandwidthOverridePct = pct;
        }
      }
    }
  }

  // 2. @Assignee (matches displayName prefix or email prefix)
  if (!ignored.has('assignee') && members.length > 0) {
    const atRegex = /(?:^|\s)@([a-zA-Z0-9._-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = atRegex.exec(input)) !== null) {
      const needle = m[1].toLowerCase();
      const matched = members.find(
        (u) =>
          u.displayName.toLowerCase().startsWith(needle) ||
          u.email.toLowerCase().startsWith(needle)
      );
      if (matched) {
        const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
        const end = m.index + m[0].length;
        if (claim({ kind: 'assignee', raw: m[0].trim(), label: `@${matched.displayName}`, start, end })) {
          assigneeId = matched.uid;
          break;
        }
      }
    }
  }

  // 3. #Tags (matches existing workspace tags)
  if (!ignored.has('tag') && tags.length > 0) {
    const hashRegex = /(?:^|\s)#([a-zA-Z0-9_-]+)/g;
    let m: RegExpExecArray | null;
    while ((m = hashRegex.exec(input)) !== null) {
      const needle = m[1].toLowerCase().replace(/[-_]/g, ' ');
      const matched = tags.find(
        (t) =>
          t.name.toLowerCase() === needle ||
          t.name.toLowerCase().replace(/\s+/g, '') === needle.replace(/\s+/g, '') ||
          t.name.toLowerCase().startsWith(needle)
      );
      if (matched && !tagIds.includes(matched.id)) {
        const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
        const end = m.index + m[0].length;
        if (
          claim({
            kind: 'tag',
            raw: m[0].trim(),
            label: `#${matched.name}`,
            start,
            end,
            value: matched.id,
          })
        ) {
          tagIds.push(matched.id);
        }
      }
    }
  }

  // 4. Duration (e.g., "1h30m", "1.5h", "45m", "30 mins", "2 hours")
  if (!ignored.has('duration')) {
    const comboMatch = /(?:^|\s)(\d+)\s*h(?:r|rs|our|ours)?\s*(\d{1,2})\s*m(?:in|ins|inutes?)?(?=\s|$|[.,!?])/i.exec(input);
    if (comboMatch) {
      const mins = Number(comboMatch[1]) * 60 + Number(comboMatch[2]);
      const start = comboMatch.index + (comboMatch[0].startsWith(' ') ? 1 : 0);
      const end = comboMatch.index + comboMatch[0].length;
      if (mins > 0 && claim({ kind: 'duration', raw: comboMatch[0].trim(), label: `${comboMatch[1]}h ${comboMatch[2]}m`, start, end })) {
        durationMinutes = mins;
      }
    } else {
      const singleDur = /(?:^|\s)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)(?=\s|$|[.,!?])/i.exec(input);
      if (singleDur) {
        const num = Number(singleDur[1]);
        const unit = singleDur[2].toLowerCase();
        const mins = unit.startsWith('h') ? Math.round(num * 60) : Math.round(num);
        if (mins > 0 && mins <= 720) {
          const start = singleDur.index + (singleDur[0].startsWith(' ') ? 1 : 0);
          const end = singleDur.index + singleDur[0].length;
          const label = mins >= 60 ? (mins % 60 === 0 ? `${mins / 60}h` : `${Math.floor(mins / 60)}h ${mins % 60}m`) : `${mins}m`;
          if (claim({ kind: 'duration', raw: singleDur[0].trim(), label, start, end })) {
            durationMinutes = mins;
          }
        }
      }
    }
  }

  // 5. Time (e.g., "at 2pm", "2:30pm", "14:30", "9am")
  if (!ignored.has('time')) {
    const time12 = /(?:^|\s)(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\s|$|[.,!?])/i.exec(input);
    if (time12) {
      let h = Number(time12[1]);
      const m = Number(time12[2] || '0');
      const ap = time12[3].toLowerCase();
      if (h >= 1 && h <= 12 && m >= 0 && m <= 59) {
        if (ap === 'pm' && h !== 12) h += 12;
        if (ap === 'am' && h === 12) h = 0;
        const formatted24 = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        const label = `${time12[1]}:${String(m).padStart(2, '0')} ${ap.toUpperCase()}`;
        const start = time12.index + (time12[0].startsWith(' ') ? 1 : 0);
        const end = time12.index + time12[0].length;
        if (claim({ kind: 'time', raw: time12[0].trim(), label, start, end })) {
          scheduledTime = formatted24;
        }
      }
    } else {
      const time24 = /(?:^|\s)(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s|$|[.,!?])/i.exec(input);
      if (time24) {
        const h = Number(time24[1]);
        const m = Number(time24[2]);
        const formatted24 = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        const start = time24.index + (time24[0].startsWith(' ') ? 1 : 0);
        const end = time24.index + time24[0].length;
        if (claim({ kind: 'time', raw: time24[0].trim(), label: formatted24, start, end })) {
          scheduledTime = formatted24;
        }
      }
    }
  }

  // 6. Dates (today, tomorrow/tmr, in N days/weeks, next weekday / weekday, Mon D, MM/DD)
  if (!ignored.has('date')) {
    const relSimple = /(?:^|\s)(today|tomorrow|tmr|tmrw)(?=\s|$|[.,!?])/i.exec(input);
    const inOffset = /(?:^|\s)in\s+(\d{1,3})\s+(day|days|week|weeks)(?=\s|$|[.,!?])/i.exec(input);
    const weekdayMatch = /(?:^|\s)(next\s+)?(sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)(?=\s|$|[.,!?])/i.exec(input);
    const monthDay = /(?:^|\s)(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?=\s|$|[.,!?])/i.exec(input);
    const slashDate = /(?:^|\s)(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?=\s|$|[.,!?])/.exec(input);

    if (relSimple) {
      const word = relSimple[1].toLowerCase();
      const target = word === 'today' ? todayStr : toLocalDateString(addDays(baseDate, 1));
      const label = word === 'today' ? 'Today' : 'Tomorrow';
      const start = relSimple.index + (relSimple[0].startsWith(' ') ? 1 : 0);
      const end = relSimple.index + relSimple[0].length;
      if (claim({ kind: 'date', raw: relSimple[0].trim(), label, start, end })) {
        scheduledDate = target;
      }
    } else if (inOffset) {
      const n = Number(inOffset[1]);
      const isWeek = inOffset[2].toLowerCase().startsWith('week');
      const targetDate = isWeek ? addWeeks(baseDate, n) : addDays(baseDate, n);
      const target = toLocalDateString(targetDate);
      const start = inOffset.index + (inOffset[0].startsWith(' ') ? 1 : 0);
      const end = inOffset.index + inOffset[0].length;
      if (claim({ kind: 'date', raw: inOffset[0].trim(), label: target, start, end })) {
        scheduledDate = target;
      }
    } else if (weekdayMatch) {
      const hasNext = Boolean(weekdayMatch[1]);
      const targetDow = WEEKDAY_MAP[weekdayMatch[2].toLowerCase()];
      const currentDow = baseDate.getDay();
      let delta = (targetDow - currentDow + 7) % 7;
      if (delta === 0 || hasNext) delta += 7;
      const target = toLocalDateString(addDays(baseDate, delta));
      const label = weekdayMatch[0].trim();
      const start = weekdayMatch.index + (weekdayMatch[0].startsWith(' ') ? 1 : 0);
      const end = weekdayMatch.index + weekdayMatch[0].length;
      if (claim({ kind: 'date', raw: label, label: label[0].toUpperCase() + label.slice(1), start, end })) {
        scheduledDate = target;
      }
    } else if (monthDay) {
      const monthIdx = MONTH_MAP[monthDay[1].toLowerCase()];
      const dayNum = Number(monthDay[2]);
      if (monthIdx !== undefined && dayNum >= 1 && dayNum <= 31) {
        const year = baseDate.getFullYear();
        let candidate = new Date(year, monthIdx, dayNum, 12, 0, 0);
        // Reject rolled-over invalid dates like "feb 30" -> March 2
        if (candidate.getMonth() === monthIdx && candidate.getDate() === dayNum) {
          if (toLocalDateString(candidate) < todayStr) {
            const nextYearCandidate = new Date(year + 1, monthIdx, dayNum, 12, 0, 0);
            if (
              nextYearCandidate.getMonth() === monthIdx &&
              nextYearCandidate.getDate() === dayNum
            ) {
              candidate = nextYearCandidate;
            }
          }
          const target = toLocalDateString(candidate);
          const start = monthDay.index + (monthDay[0].startsWith(' ') ? 1 : 0);
          const end = monthDay.index + monthDay[0].length;
          if (claim({ kind: 'date', raw: monthDay[0].trim(), label: monthDay[0].trim(), start, end })) {
            scheduledDate = target;
          }
        }
      }
    } else if (slashDate) {
      const month = Number(slashDate[1]);
      const day = Number(slashDate[2]);
      const afterSlice = input.slice(slashDate.index + slashDate[0].length);
      const looksLikeFraction = !slashDate[3] && /^\s+of\b/i.test(afterSlice);
      if (!looksLikeFraction && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        let year = slashDate[3] ? Number(slashDate[3]) : baseDate.getFullYear();
        if (year < 100) year += 2000;
        let candidate = new Date(year, month - 1, day, 12, 0, 0);
        // Reject rolled-over invalid dates like "2/30" -> March 2
        if (candidate.getMonth() === month - 1 && candidate.getDate() === day) {
          if (!slashDate[3] && toLocalDateString(candidate) < todayStr) {
            const nextYearCandidate = new Date(year + 1, month - 1, day, 12, 0, 0);
            if (
              nextYearCandidate.getMonth() === month - 1 &&
              nextYearCandidate.getDate() === day
            ) {
              candidate = nextYearCandidate;
            }
          }
          const target = toLocalDateString(candidate);
          const start = slashDate.index + (slashDate[0].startsWith(' ') ? 1 : 0);
          const end = slashDate.index + slashDate[0].length;
          if (claim({ kind: 'date', raw: slashDate[0].trim(), label: target, start, end })) {
            scheduledDate = target;
          }
        }
      }
    } else {
      const somedayMatch = /(?:^|\s)(someday)(?=\s|$|[.,!?])/i.exec(input);
      if (somedayMatch) {
        const start = somedayMatch.index + (somedayMatch[0].startsWith(' ') ? 1 : 0);
        const end = somedayMatch.index + somedayMatch[0].length;
        if (claim({ kind: 'date', raw: somedayMatch[1], label: 'Someday', start, end, value: 'someday' })) {
          isSomeday = true;
          scheduledDate = null;
        }
      }
    }
  }

  // 6b. Priority token (e.g. "p1", "p2", "p3", "!high", "!med", "!low", "!!!", "!!")
  if (!ignored.has('priority')) {
    const priRegex = /(?:^|\s)(p[1-3]|!(?:high|med|medium|low)|!!!|!!)(?=\s|$|[.,])/i;
    const pm = priRegex.exec(input);
    if (pm) {
      const rawTok = pm[1].toLowerCase();
      let parsedPri: TaskPriority | null = null;
      if (rawTok === 'p1' || rawTok === '!high' || rawTok === '!!!') parsedPri = 'high';
      else if (rawTok === 'p2' || rawTok === '!med' || rawTok === '!medium' || rawTok === '!!')
        parsedPri = 'medium';
      else if (rawTok === 'p3' || rawTok === '!low') parsedPri = 'low';

      if (parsedPri) {
        const start = pm.index + (pm[0].startsWith(' ') ? 1 : 0);
        const end = pm.index + pm[0].length;
        const label =
          parsedPri === 'high' ? 'High Priority' : parsedPri === 'medium' ? 'Medium Priority' : 'Low Priority';
        if (claim({ kind: 'priority', raw: pm[1], label, start, end, value: parsedPri })) {
          priority = parsedPri;
        }
      }
    }
  }

  // 7. Complexity / Difficulty keyword (e.g. "low", "easy", "med", "high", "hard", "draining")
  if (!ignored.has('complexity')) {
    const compRegex = /(?:^|\s)(low|easy|med|medium|high|hard|draining|heavy)(?=\s|$|[.,!?])/gi;
    let m: RegExpExecArray | null;
    while ((m = compRegex.exec(input)) !== null) {
      const start = m.index + (m[0].startsWith(' ') ? 1 : 0);
      const end = m.index + m[0].length;
      const lvl = COMPLEXITY_KEYWORDS[m[1].toLowerCase()];
      if (lvl && claim({ kind: 'complexity', raw: m[0].trim(), label: lvl[0].toUpperCase() + lvl.slice(1), start, end })) {
        complexity = lvl;
        break;
      }
    }
  }

  // Strip claimed spans from input to produce a clean task title
  const sortedSpans = [...spans].sort((a, b) => a.start - b.start);
  let clean = '';
  let cursor = 0;
  for (const s of sortedSpans) {
    clean += input.slice(cursor, s.start);
    cursor = s.end;
  }
  clean += input.slice(cursor);
  const cleanTitle = clean.replace(/\s{2,}/g, ' ').replace(/^[\s,-]+|[\s,-]+$/g, '').trim();

  return {
    cleanTitle: cleanTitle || input.trim(),
    scheduledDate,
    scheduledTime,
    isSomeday,
    durationMinutes,
    complexity,
    priority,
    bandwidthOverridePct,
    assigneeId,
    tagIds,
    tokens,
  };
}
