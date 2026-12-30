import * as net from 'node:net';
import { getLocalDateTimeParts } from './calendarMapping';

export interface ParsedIcsEvent {
  uid: string;
  occurrenceKey: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  htmlLink: string | null;
}

export interface ParseIcsOptions {
  windowStartYmd: string;
  windowEndYmd: string;
  timeZone: string;
  maxEvents?: number;
}

export interface ParseIcsResult {
  calendarName: string | null;
  events: ParsedIcsEvent[];
  truncated: boolean;
}

export type UrlValidationResult =
  | { ok: true; url: URL; normalizedUrl: string; host: string }
  | { ok: false; error: string };

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const WINDOWS_TZ_MAP: Record<string, string> = {
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'GMT Standard Time': 'Europe/London',
  'UTC': 'UTC',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Israel Standard Time': 'Asia/Jerusalem',
  'India Standard Time': 'Asia/Kolkata',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'Tokyo Standard Time': 'Asia/Tokyo',
};

const WEEKDAY_INDEX: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

const MAX_RECURRENCE_ITERATIONS = 1000;
const MAX_TOTAL_ITERATIONS = 5000;
const MAX_TOTAL_OCCURRENCES = 2000;
const MAX_VEVENTS = 2000;
const MAX_RRULE_COUNT = 2000;
const DEFAULT_MAX_EVENTS = 500;
const MAX_TZ_CACHE_SIZE = 128;

const tzPartsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const validTzCache = new Set<string>(['UTC']);

function getCachedPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  const key = timeZone || 'UTC';
  const existing = tzPartsFormatterCache.get(key);
  if (existing) return existing;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: key,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  if (tzPartsFormatterCache.size >= MAX_TZ_CACHE_SIZE) {
    const firstKey = tzPartsFormatterCache.keys().next().value;
    if (firstKey !== undefined) tzPartsFormatterCache.delete(firstKey);
  }
  tzPartsFormatterCache.set(key, fmt);
  return fmt;
}

interface ParseBudget {
  iterations: number;
  occurrences: number;
  truncated: boolean;
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local (including cloud metadata 169.254.169.254), CGNAT, multicast,
 * or otherwise non-publicly-routable range.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIpv4(mapped);
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIpv4(ipv4);
      }
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    return isPrivateOrReservedIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    // Strip zone index if present
    const clean = ip.split('%')[0];
    // Expand first hextet to check ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    const firstPart = clean.split(':')[0];
    if (!firstPart) {
      // Starts with :: (e.g. ::1, ::ffff:..., ::0) — treat all ::/16 as non-public
      return true;
    }
    const first = parseInt(firstPart, 16);
    if (Number.isNaN(first)) return true;
    // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
    if ((first & 0xfe00) === 0xfc00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if ((first & 0xffc0) === 0xfec0) return true;
    if ((first & 0xff00) === 0xff00) return true;
    // Documentation 2001:db8::/32
    if (clean.startsWith('2001:db8:') || clean.startsWith('2001:0db8:')) return true;
    return false;
  }

  return true;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 & 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a >= 224) return true; // multicast & reserved
  return false;
}

/**
 * Validates and normalizes an external `.ics` / `webcal://` URL against SSRF.
 * Normalizes `webcal://` and `webcals://` to `https://`, requires HTTPS on port 443,
 * blocks credentials and internal/localhost/private-IP hosts.
 */
export function normalizeAndValidateIcsUrl(rawUrl: string): UrlValidationResult {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please paste a calendar feed URL.' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: 'Calendar feed URL is too long.' };
  }

  let candidate = trimmed;
  if (/^webcals?:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^webcals?:\/\//i, 'https://');
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: 'Invalid URL format. Paste a webcal:// or https:// calendar link.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only secure webcal:// or https:// calendar feed links are supported.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Calendar feed URLs cannot contain embedded credentials.' };
  }

  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: 'Calendar feed URLs must use the standard HTTPS port.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname.length > 253) {
    return { ok: false, error: 'Invalid calendar host.' };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.lan')
  ) {
    return { ok: false, error: 'Private or local network calendar URLs are not allowed.' };
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      return { ok: false, error: 'Private IP calendar URLs are not allowed.' };
    }
  } else if (!hostname.includes('.')) {
    return { ok: false, error: 'Calendar feed URL must use a valid public domain.' };
  }

  return {
    ok: true,
    url: parsed,
    normalizedUrl: parsed.toString(),
    host: hostname,
  };
}

function unfoldIcsLines(icsText: string): string[] {
  const normalized = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const unfolded: string[] = [];
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line.length > 0) {
      unfolded.push(line);
    }
  }
  return unfolded;
}

interface IcsProp {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseIcsLine(line: string): IcsProp | null {
  let colonIdx = -1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);

  const parts: string[] = [];
  let cur = '';
  inQuotes = false;
  for (let i = 0; i < left.length; i++) {
    const ch = left[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      cur += ch;
    } else if (ch === ';' && !inQuotes) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  parts.push(cur);

  const name = parts[0].trim().toUpperCase();
  const params: Record<string, string> = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf('=');
    if (eq > 0) {
      const k = parts[i].slice(0, eq).trim().toUpperCase();
      const v = parts[i].slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
      params[k] = v;
    }
  }

  return { name, params, value };
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function resolveTimeZone(tzid: string | undefined, fallbackTz: string): string {
  if (!tzid) return fallbackTz || 'UTC';
  const cleaned = tzid.replace(/^\/+/, '').trim();
  const mapped = WINDOWS_TZ_MAP[cleaned] || cleaned;
  if (validTzCache.has(mapped)) return mapped;
  try {
    getCachedPartsFormatter(mapped);
    if (validTzCache.size < MAX_TZ_CACHE_SIZE) {
      validTzCache.add(mapped);
    }
    return mapped;
  } catch {
    return fallbackTz || 'UTC';
  }
}

/**
 * Converts a wall-clock datetime in a specific IANA timezone to a UTC Date.
 */
function zonedWallClockToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): Date {
  const targetUtcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const guessDate = new Date(targetUtcGuess);
  const parts = getLocalPartsWithSeconds(guessDate, timeZone);
  const renderedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  const offsetMs = renderedAsUtc - targetUtcGuess;
  const adjusted = new Date(targetUtcGuess - offsetMs);

  // Second pass handles DST transition boundaries accurately
  const verify = getLocalPartsWithSeconds(adjusted, timeZone);
  const verifyAsUtc = Date.UTC(
    verify.year,
    verify.month - 1,
    verify.day,
    verify.hour,
    verify.minute,
    verify.second
  );
  const diffMs = verifyAsUtc - targetUtcGuess;
  return diffMs !== 0 ? new Date(adjusted.getTime() - diffMs) : adjusted;
}

function getLocalPartsWithSeconds(
  date: Date,
  timeZone: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const fmt = getCachedPartsFormatter(timeZone || 'UTC');
  const parts = fmt.formatToParts(date);
  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  return {
    year: num('year'),
    month: num('month'),
    day: num('day'),
    hour: num('hour') % 24,
    minute: num('minute'),
    second: num('second'),
  };
}

interface ParsedDateTime {
  date: Date;
  isAllDay: boolean;
  /** Wall-clock date/time in source timezone for recurrence expansion */
  wallYear: number;
  wallMonth: number;
  wallDay: number;
  wallHour: number;
  wallMinute: number;
  wallSecond: number;
  sourceTz: string;
  isUtc: boolean;
}

function parseIcsDateTime(
  rawValue: string,
  params: Record<string, string>,
  fallbackTz: string
): ParsedDateTime | null {
  const val = rawValue.trim();
  const isDateOnly = params.VALUE?.toUpperCase() === 'DATE' || /^\d{8}$/.test(val);
  if (isDateOnly) {
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(val);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    return {
      date: new Date(Date.UTC(year, month - 1, day, 0, 0, 0)),
      isAllDay: true,
      wallYear: year,
      wallMonth: month,
      wallDay: day,
      wallHour: 0,
      wallMinute: 0,
      wallSecond: 0,
      sourceTz: fallbackTz,
      isUtc: false,
    };
  }

  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(val);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const isUtc = Boolean(m[7]);

  if (isUtc) {
    return {
      date: new Date(Date.UTC(year, month - 1, day, hour, minute, second)),
      isAllDay: false,
      wallYear: year,
      wallMonth: month,
      wallDay: day,
      wallHour: hour,
      wallMinute: minute,
      wallSecond: second,
      sourceTz: 'UTC',
      isUtc: true,
    };
  }

  const sourceTz = resolveTimeZone(params.TZID, fallbackTz);
  const date = zonedWallClockToUtcDate(year, month, day, hour, minute, second, sourceTz);
  return {
    date,
    isAllDay: false,
    wallYear: year,
    wallMonth: month,
    wallDay: day,
    wallHour: hour,
    wallMinute: minute,
    wallSecond: second,
    sourceTz,
    isUtc: false,
  };
}

function parseIcsDurationMs(raw: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim()
  );
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const weeks = Number(m[2] || 0);
  const days = Number(m[3] || 0);
  const hours = Number(m[4] || 0);
  const minutes = Number(m[5] || 0);
  const seconds = Number(m[6] || 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds;
  return sign * totalSec * 1000;
}

interface ParsedRRule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  interval: number;
  count?: number;
  untilMs?: number;
  byDay?: Array<{ ordinal: number | null; weekday: number }>;
  byMonthDay?: number[];
  byMonth?: number[];
}

function parseRRule(raw: string, fallbackTz: string): ParsedRRule | null {
  const kv: Record<string, string> = {};
  for (const part of raw.trim().split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) {
      kv[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().toUpperCase();
    }
  }
  const freq = kv.FREQ;
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') {
    return null;
  }
  const interval = Math.max(1, Math.min(365, parseInt(kv.INTERVAL || '1', 10) || 1));
  const rawCount = kv.COUNT ? parseInt(kv.COUNT, 10) : NaN;
  const count = !Number.isNaN(rawCount) && rawCount > 0 ? Math.min(MAX_RRULE_COUNT, rawCount) : undefined;
  let untilMs: number | undefined;
  if (kv.UNTIL) {
    const parsedUntil = parseIcsDateTime(kv.UNTIL, {}, fallbackTz);
    if (parsedUntil) {
      untilMs = parsedUntil.isAllDay
        ? parsedUntil.date.getTime() + 86_400_000 - 1
        : parsedUntil.date.getTime();
    }
  }
  let byDay: Array<{ ordinal: number | null; weekday: number }> | undefined;
  if (kv.BYDAY) {
    byDay = [];
    for (const token of kv.BYDAY.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token.trim());
      if (m) {
        byDay.push({
          ordinal: m[1] ? parseInt(m[1], 10) : null,
          weekday: WEEKDAY_INDEX[m[2]],
        });
      }
    }
  }
  const byMonthDay = kv.BYMONTHDAY
    ? kv.BYMONTHDAY.split(',')
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => !Number.isNaN(n) && n !== 0 && n >= -31 && n <= 31)
    : undefined;
  const byMonth = kv.BYMONTH
    ? kv.BYMONTH.split(',')
        .map((n) => parseInt(n.trim(), 10))
        .filter((n) => !Number.isNaN(n) && n >= 1 && n <= 12)
    : undefined;

  return { freq, interval, count, untilMs, byDay, byMonthDay, byMonth };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function makeOccurrenceDate(
  start: ParsedDateTime,
  year: number,
  month: number,
  day: number
): Date {
  if (start.isUtc) {
    return new Date(Date.UTC(year, month - 1, day, start.wallHour, start.wallMinute, start.wallSecond));
  }
  return zonedWallClockToUtcDate(
    year,
    month,
    day,
    start.wallHour,
    start.wallMinute,
    start.wallSecond,
    start.sourceTz
  );
}

function expandRRuleOccurrences(
  start: ParsedDateTime,
  rrule: ParsedRRule,
  windowStartMs: number,
  windowEndMs: number,
  budget: ParseBudget
): Date[] {
  const results: Date[] = [];
  const effectiveEndMs = rrule.untilMs !== undefined ? Math.min(rrule.untilMs, windowEndMs) : windowEndMs;
  if (start.date.getTime() > effectiveEndMs) return results;

  let generatedCount = 0;
  let iterations = 0;

  const canIterate = (): boolean =>
    iterations < MAX_RECURRENCE_ITERATIONS &&
    budget.iterations < MAX_TOTAL_ITERATIONS &&
    budget.occurrences < MAX_TOTAL_OCCURRENCES;

  const pushCandidate = (dt: Date): 'stop' | 'continue' => {
    const ms = dt.getTime();
    if (ms < start.date.getTime()) return 'continue';
    if (ms > effectiveEndMs) return 'stop';
    generatedCount++;
    if (rrule.count !== undefined && generatedCount > rrule.count) return 'stop';
    if (ms >= windowStartMs && ms <= windowEndMs) {
      if (budget.occurrences >= MAX_TOTAL_OCCURRENCES) {
        budget.truncated = true;
        return 'stop';
      }
      budget.occurrences++;
      results.push(dt);
    }
    return 'continue';
  };

  if (rrule.freq === 'DAILY') {
    const baseDayUtc = Date.UTC(start.wallYear, start.wallMonth - 1, start.wallDay, 12, 0, 0);
    let step = 0;
    // Fast-forward when there is no COUNT constraint and start is far in the past
    if (!rrule.count && start.date.getTime() < windowStartMs - 86_400_000 * 2) {
      const diffDays = Math.floor((windowStartMs - start.date.getTime()) / 86_400_000) - 2;
      if (diffDays > 0) {
        step = Math.floor(diffDays / rrule.interval) * rrule.interval;
      }
    }
    while (canIterate()) {
      iterations++;
      budget.iterations++;
      const d = new Date(baseDayUtc + step * 86_400_000);
      const dt = makeOccurrenceDate(start, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      if (pushCandidate(dt) === 'stop') return results;
      step += rrule.interval;
    }
    if (!canIterate()) budget.truncated = true;
    return results;
  }

  if (rrule.freq === 'WEEKLY') {
    const startNoon = new Date(Date.UTC(start.wallYear, start.wallMonth - 1, start.wallDay, 12, 0, 0));
    const startDow = startNoon.getUTCDay();
    const weekStartNoonMs = startNoon.getTime() - startDow * 86_400_000;
    const weekdays =
      rrule.byDay && rrule.byDay.length > 0
        ? Array.from(new Set(rrule.byDay.map((b) => b.weekday))).sort((a, b) => a - b)
        : [startDow];

    let weekIndex = 0;
    if (!rrule.count && start.date.getTime() < windowStartMs - 7 * 86_400_000) {
      const diffWeeks = Math.floor((windowStartMs - start.date.getTime()) / (7 * 86_400_000)) - 1;
      if (diffWeeks > 0) {
        weekIndex = Math.floor(diffWeeks / rrule.interval) * rrule.interval;
      }
    }

    while (canIterate()) {
      iterations++;
      budget.iterations++;
      let stopped = false;
      for (const wd of weekdays) {
        const d = new Date(weekStartNoonMs + (weekIndex * 7 + wd) * 86_400_000);
        const dt = makeOccurrenceDate(start, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
        if (pushCandidate(dt) === 'stop') {
          stopped = true;
          break;
        }
      }
      if (stopped) return results;
      weekIndex += rrule.interval;
    }
    if (!canIterate()) budget.truncated = true;
    return results;
  }

  if (rrule.freq === 'MONTHLY') {
    let monthOffset = 0;
    if (!rrule.count && start.date.getTime() < windowStartMs - 62 * 86_400_000) {
      const winDate = new Date(windowStartMs);
      const approxMonths =
        (winDate.getUTCFullYear() - start.wallYear) * 12 +
        (winDate.getUTCMonth() + 1 - start.wallMonth) -
        2;
      if (approxMonths > 0) {
        monthOffset = Math.floor(approxMonths / rrule.interval) * rrule.interval;
      }
    }

    while (canIterate()) {
      iterations++;
      budget.iterations++;
      const totalMonths = start.wallYear * 12 + (start.wallMonth - 1) + monthOffset;
      const year = Math.floor(totalMonths / 12);
      const month = (totalMonths % 12) + 1;
      const dim = daysInMonth(year, month);
      const candidateDays: number[] = [];

      if (rrule.byDay && rrule.byDay.length > 0) {
        for (const rule of rrule.byDay) {
          const matchingDays: number[] = [];
          for (let d = 1; d <= dim; d++) {
            if (new Date(Date.UTC(year, month - 1, d)).getUTCDay() === rule.weekday) {
              matchingDays.push(d);
            }
          }
          if (rule.ordinal === null) {
            candidateDays.push(...matchingDays);
          } else if (rule.ordinal > 0 && rule.ordinal <= matchingDays.length) {
            candidateDays.push(matchingDays[rule.ordinal - 1]);
          } else if (rule.ordinal < 0 && Math.abs(rule.ordinal) <= matchingDays.length) {
            candidateDays.push(matchingDays[matchingDays.length + rule.ordinal]);
          }
        }
      } else {
        const monthDays = rrule.byMonthDay && rrule.byMonthDay.length > 0
          ? rrule.byMonthDay
          : [start.wallDay];
        for (const md of monthDays) {
          const resolved = md > 0 ? md : dim + 1 + md;
          if (resolved >= 1 && resolved <= dim) {
            candidateDays.push(resolved);
          }
        }
      }

      const uniqueDays = Array.from(new Set(candidateDays)).sort((a, b) => a - b);
      let stopped = false;
      for (const d of uniqueDays) {
        const dt = makeOccurrenceDate(start, year, month, d);
        if (pushCandidate(dt) === 'stop') {
          stopped = true;
          break;
        }
      }
      if (stopped) return results;
      // If month is already past effectiveEndMs, stop even when candidateDays was empty
      if (Date.UTC(year, month - 1, 1) > effectiveEndMs + 86_400_000) return results;
      monthOffset += rrule.interval;
    }
    if (!canIterate()) budget.truncated = true;
    return results;
  }

  // YEARLY
  let yearOffset = 0;
  if (!rrule.count && start.date.getTime() < windowStartMs - 400 * 86_400_000) {
    const winYear = new Date(windowStartMs).getUTCFullYear();
    const diffYears = winYear - start.wallYear - 1;
    if (diffYears > 0) {
      yearOffset = Math.floor(diffYears / rrule.interval) * rrule.interval;
    }
  }

  while (canIterate()) {
    iterations++;
    budget.iterations++;
    const year = start.wallYear + yearOffset;
    const months = rrule.byMonth && rrule.byMonth.length > 0 ? rrule.byMonth : [start.wallMonth];
    let stopped = false;
    for (const month of months) {
      const dim = daysInMonth(year, month);
      const day = Math.min(start.wallDay, dim);
      const dt = makeOccurrenceDate(start, year, month, day);
      if (pushCandidate(dt) === 'stop') {
        stopped = true;
        break;
      }
    }
    if (stopped) return results;
    if (Date.UTC(year, 0, 1) > effectiveEndMs + 86_400_000) return results;
    yearOffset += rrule.interval;
  }
  if (!canIterate()) budget.truncated = true;

  return results;
}

interface RawVEvent {
  uid: string;
  summary: string;
  dtstart?: IcsProp;
  dtend?: IcsProp;
  duration?: string;
  rrule?: string;
  exdates: IcsProp[];
  recurrenceId?: IcsProp;
  status?: string;
  url?: string;
}

function sanitizeEventUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) && trimmed.length <= 1024) {
    return trimmed;
  }
  return null;
}

/**
 * Parses an RFC 5545 `.ics` calendar string into timed events within the requested
 * `[windowStartYmd, windowEndYmd]` range (in the user's `timeZone`).
 */
export function parseIcsCalendar(icsText: string, options: ParseIcsOptions): ParseIcsResult {
  const { windowStartYmd, windowEndYmd, timeZone, maxEvents = DEFAULT_MAX_EVENTS } = options;
  const lines = unfoldIcsLines(icsText);

  // Compute padded UTC window bounds (+/- 2 days around local window for timezone safety)
  // before parsing VEVENTs so past/out-of-window events do not consume MAX_VEVENTS.
  const [sy, sm, sd] = windowStartYmd.split('-').map(Number);
  const [ey, em, ed] = windowEndYmd.split('-').map(Number);
  const windowStartMs = Date.UTC(sy, sm - 1, sd - 2, 0, 0, 0);
  const windowEndMs = Date.UTC(ey, em - 1, ed + 2, 23, 59, 59);

  let calendarName: string | null = null;
  const rawEvents: RawVEvent[] = [];
  let truncated = false;
  let inEvent = false;
  let inAlarm = false;
  let current: RawVEvent | null = null;

  const isCandidateInWindow = (ev: RawVEvent): boolean => {
    if (!ev.dtstart) return false;
    // Keep cancelled RECURRENCE-ID overrides so they can suppress master occurrences
    if (ev.status === 'CANCELLED' && !ev.recurrenceId) return false;

    const start = parseIcsDateTime(ev.dtstart.value, ev.dtstart.params, timeZone);
    if (!start || start.isAllDay) return false;
    const startMs = start.date.getTime();

    if (ev.recurrenceId) {
      const recDt = parseIcsDateTime(ev.recurrenceId.value, ev.recurrenceId.params, timeZone);
      const recMs = recDt?.date.getTime();
      const startInWin = startMs >= windowStartMs && startMs <= windowEndMs;
      const recInWin = recMs !== undefined && recMs >= windowStartMs && recMs <= windowEndMs;
      return startInWin || recInWin;
    }

    if (ev.rrule) {
      if (startMs > windowEndMs) return false;
      const rrule = parseRRule(ev.rrule, start.sourceTz);
      if (!rrule) return false;
      if (rrule.untilMs !== undefined && rrule.untilMs < windowStartMs) return false;
      return true;
    }

    return startMs >= windowStartMs && startMs <= windowEndMs;
  };

  for (const line of lines) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      inEvent = true;
      inAlarm = false;
      current = { uid: '', summary: '', exdates: [] };
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (current && isCandidateInWindow(current)) {
        if (rawEvents.length < MAX_VEVENTS) {
          rawEvents.push(current);
        } else {
          truncated = true;
        }
      }
      inEvent = false;
      inAlarm = false;
      current = null;
      continue;
    }
    if (upper === 'BEGIN:VALARM') {
      inAlarm = true;
      continue;
    }
    if (upper === 'END:VALARM') {
      inAlarm = false;
      continue;
    }
    if (inAlarm) continue;

    const prop = parseIcsLine(line);
    if (!prop) continue;

    if (!inEvent) {
      if (prop.name === 'X-WR-CALNAME' && prop.value.trim()) {
        calendarName = unescapeIcsText(prop.value);
      }
      continue;
    }

    if (!current) continue;
    switch (prop.name) {
      case 'UID':
        current.uid = prop.value.trim();
        break;
      case 'SUMMARY':
        current.summary = unescapeIcsText(prop.value);
        break;
      case 'DTSTART':
        current.dtstart = prop;
        break;
      case 'DTEND':
        current.dtend = prop;
        break;
      case 'DURATION':
        current.duration = prop.value.trim();
        break;
      case 'RRULE':
        current.rrule = prop.value.trim();
        break;
      case 'EXDATE':
        current.exdates.push(prop);
        break;
      case 'RECURRENCE-ID':
        current.recurrenceId = prop;
        break;
      case 'STATUS':
        current.status = prop.value.trim().toUpperCase();
        break;
      case 'URL':
        current.url = prop.value.trim();
        break;
    }
  }

  // Build override map keyed by `${uid}::${recurrenceTimestampMs}`
  const overriddenKeys = new Set<string>();
  const overrideEvents: RawVEvent[] = [];
  const masterEvents: RawVEvent[] = [];

  for (const ev of rawEvents) {
    if (!ev.dtstart) continue;
    if (ev.recurrenceId && ev.uid) {
      const recDt = parseIcsDateTime(ev.recurrenceId.value, ev.recurrenceId.params, timeZone);
      if (recDt) {
        overriddenKeys.add(`${ev.uid}::${recDt.date.getTime()}`);
      }
      overrideEvents.push(ev);
    } else {
      masterEvents.push(ev);
    }
  }

  const results: ParsedIcsEvent[] = [];

  const emitInstance = (
    uid: string,
    title: string,
    startDt: Date,
    durationMs: number,
    htmlLink: string | null
  ) => {
    const endDt = new Date(startDt.getTime() + Math.max(15 * 60_000, durationMs));
    const localStart = getLocalDateTimeParts(startDt, timeZone);
    const localEnd = getLocalDateTimeParts(endDt, timeZone);
    if (localStart.dateStr < windowStartYmd || localStart.dateStr > windowEndYmd) {
      return;
    }
    if (results.length >= maxEvents) {
      truncated = true;
      return;
    }
    const durationMinutes = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60_000));
    results.push({
      uid,
      occurrenceKey: `${localStart.dateStr}_${localStart.timeStr.replace(':', '')}`,
      title: title || 'Calendar Event',
      date: localStart.dateStr,
      startTime: localStart.timeStr,
      endTime: localEnd.timeStr,
      durationMinutes,
      htmlLink,
    });
  };

  const computeDurationMs = (ev: RawVEvent, start: ParsedDateTime): number => {
    if (ev.dtend) {
      const end = parseIcsDateTime(ev.dtend.value, ev.dtend.params, timeZone);
      if (end && end.date.getTime() > start.date.getTime()) {
        return end.date.getTime() - start.date.getTime();
      }
    }
    if (ev.duration) {
      const dur = parseIcsDurationMs(ev.duration);
      if (dur && dur > 0) return dur;
    }
    return 30 * 60_000;
  };

  // Process master (non-override) events with a global CPU/occurrence budget (H3)
  const budget: ParseBudget = { iterations: 0, occurrences: 0, truncated: false };
  for (let idx = 0; idx < masterEvents.length; idx++) {
    if (results.length >= maxEvents) {
      truncated = true;
      break;
    }
    const ev = masterEvents[idx];
    if (ev.status === 'CANCELLED') continue;
    if (!ev.dtstart) continue;

    const start = parseIcsDateTime(ev.dtstart.value, ev.dtstart.params, timeZone);
    if (!start || start.isAllDay) continue;

    const uid = ev.uid || `ics-ev-${idx}`;
    const durationMs = computeDurationMs(ev, start);
    const htmlLink = sanitizeEventUrl(ev.url);

    if (ev.rrule) {
      if (
        budget.iterations >= MAX_TOTAL_ITERATIONS ||
        budget.occurrences >= MAX_TOTAL_OCCURRENCES
      ) {
        budget.truncated = true;
        continue;
      }
      const rrule = parseRRule(ev.rrule, start.sourceTz);
      if (!rrule) continue;

      const exdateSet = new Set<number>();
      for (const exProp of ev.exdates) {
        for (const item of exProp.value.split(',')) {
          const parsedEx = parseIcsDateTime(item, exProp.params, timeZone);
          if (parsedEx) exdateSet.add(parsedEx.date.getTime());
        }
      }

      const occurrences = expandRRuleOccurrences(start, rrule, windowStartMs, windowEndMs, budget);
      for (const occDate of occurrences) {
        const occMs = occDate.getTime();
        if (exdateSet.has(occMs)) continue;
        if (overriddenKeys.has(`${uid}::${occMs}`)) continue;
        emitInstance(uid, ev.summary, occDate, durationMs, htmlLink);
      }
    } else {
      const startMs = start.date.getTime();
      if (startMs >= windowStartMs && startMs <= windowEndMs) {
        emitInstance(uid, ev.summary, start.date, durationMs, htmlLink);
      }
    }
  }

  // Process RECURRENCE-ID override events (skip cancelled overrides)
  for (let idx = 0; idx < overrideEvents.length; idx++) {
    if (results.length >= maxEvents) {
      truncated = true;
      break;
    }
    const ev = overrideEvents[idx];
    if (ev.status === 'CANCELLED') continue;
    if (!ev.dtstart) continue;

    const start = parseIcsDateTime(ev.dtstart.value, ev.dtstart.params, timeZone);
    if (!start || start.isAllDay) continue;

    const startMs = start.date.getTime();
    if (startMs < windowStartMs || startMs > windowEndMs) continue;

    const uid = ev.uid || `ics-ovr-${idx}`;
    const durationMs = computeDurationMs(ev, start);
    const htmlLink = sanitizeEventUrl(ev.url);
    emitInstance(uid, ev.summary, start.date, durationMs, htmlLink);
  }

  return { calendarName, events: results, truncated: truncated || budget.truncated };
}
