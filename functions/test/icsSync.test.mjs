import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateOrReservedIp,
  normalizeAndValidateIcsUrl,
  parseIcsCalendar,
} from '../lib/icsParser.js';
import {
  evaluateIcsRateLimitWindow,
  fetchIcsFeedText,
  sanitizeIcsEventDocId,
  toPublicIcsFeed,
} from '../lib/icsSync.js';

test('normalizeAndValidateIcsUrl normalizes webcal:// and webcals:// to https://', () => {
  const res = normalizeAndValidateIcsUrl('webcal://p123-caldav.icloud.com/published/2/abc123');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.normalizedUrl, 'https://p123-caldav.icloud.com/published/2/abc123');
    assert.equal(res.host, 'p123-caldav.icloud.com');
  }

  const res2 = normalizeAndValidateIcsUrl('webcals://calendar.example.com/feed.ics');
  assert.equal(res2.ok, true);
  if (res2.ok) {
    assert.equal(res2.normalizedUrl, 'https://calendar.example.com/feed.ics');
  }
});

test('normalizeAndValidateIcsUrl rejects SSRF, non-HTTPS, credentials, and private hosts', () => {
  const blocked = [
    '',
    'http://p123-caldav.icloud.com/cal.ics',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://localhost/cal.ics',
    'https://127.0.0.1/cal.ics',
    'https://[::1]/cal.ics',
    'https://169.254.169.254/latest/meta-data/',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://10.0.0.5/cal.ics',
    'https://172.16.0.1/cal.ics',
    'https://192.168.1.50/cal.ics',
    'https://myhost.local/cal.ics',
    'https://service.internal/cal.ics',
    'https://user:pass@p123-caldav.icloud.com/cal.ics',
    'https://p123-caldav.icloud.com:8443/cal.ics',
    'https://intranet/cal.ics',
  ];

  for (const url of blocked) {
    const res = normalizeAndValidateIcsUrl(url);
    assert.equal(res.ok, false, `Expected URL to be blocked: ${url}`);
  }
});

test('isPrivateOrReservedIp blocks IPv4, IPv6, and IPv4-mapped private/metadata addresses', () => {
  const privateIps = [
    '127.0.0.1',
    '10.20.30.40',
    '172.16.5.1',
    '172.31.255.254',
    '192.168.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:7f00:1',
  ];
  for (const ip of privateIps) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected private IP: ${ip}`);
  }

  const publicIps = ['17.248.145.10', '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'];
  for (const ip of publicIps) {
    assert.equal(isPrivateOrReservedIp(ip), false, `Expected public IP: ${ip}`);
  }
});

test('parseIcsCalendar parses Apple iCloud events, folded lines, TZID, VALARM, and skips all-day/cancelled', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Apple Family',
    'BEGIN:VEVENT',
    'UID:ev-timed-1',
    'DTSTART;TZID=America/New_York:20261215T103000',
    'DTEND;TZID=America/New_York:20261215T114500',
    'SUMMARY:Dentist Appointment\\, Dr. Sm',
    ' ith',
    'URL:https://icloud.com/event/1',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DURATION:PT15M',
    'SUMMARY:Alarm Summary Should Be Ignored',
    'END:VALARM',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:ev-allday-1',
    'DTSTART;VALUE=DATE:20261215',
    'DTEND;VALUE=DATE:20261216',
    'SUMMARY:All Day Holiday',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:ev-cancelled-1',
    'DTSTART:20261215T160000Z',
    'DTEND:20261215T170000Z',
    'STATUS:CANCELLED',
    'SUMMARY:Cancelled Meeting',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:ev-xss-url',
    'DTSTART:20261215T190000Z',
    'DURATION:PT45M',
    'SUMMARY:UTC Event',
    'URL:javascript:alert(1)',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const res = parseIcsCalendar(ics, {
    windowStartYmd: '2026-12-01',
    windowEndYmd: '2026-12-31',
    timeZone: 'America/New_York',
  });

  assert.equal(res.calendarName, 'Apple Family');
  assert.equal(res.events.length, 2);

  const dentist = res.events.find((e) => e.uid === 'ev-timed-1');
  assert.ok(dentist);
  assert.equal(dentist.title, 'Dentist Appointment, Dr. Smith');
  assert.equal(dentist.date, '2026-12-15');
  assert.equal(dentist.startTime, '10:30');
  assert.equal(dentist.endTime, '11:45');
  assert.equal(dentist.durationMinutes, 75);
  assert.equal(dentist.htmlLink, 'https://icloud.com/event/1');

  const utcEv = res.events.find((e) => e.uid === 'ev-xss-url');
  assert.ok(utcEv);
  assert.equal(utcEv.date, '2026-12-15');
  assert.equal(utcEv.startTime, '14:00');
  assert.equal(utcEv.endTime, '14:45');
  assert.equal(utcEv.durationMinutes, 45);
  assert.equal(utcEv.htmlLink, null);
});

test('parseIcsCalendar expands RRULE and applies EXDATE and RECURRENCE-ID overrides', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:weekly-standup',
    'DTSTART;TZID=America/New_York:20261207T090000',
    'DTEND;TZID=America/New_York:20261207T093000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4',
    'EXDATE;TZID=America/New_York:20261209T090000',
    'SUMMARY:Team Standup',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:weekly-standup',
    'RECURRENCE-ID;TZID=America/New_York:20261214T090000',
    'DTSTART;TZID=America/New_York:20261214T110000',
    'DTEND;TZID=America/New_York:20261214T114500',
    'SUMMARY:Moved Standup',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const res = parseIcsCalendar(ics, {
    windowStartYmd: '2026-12-01',
    windowEndYmd: '2026-12-31',
    timeZone: 'America/New_York',
  });

  // 4 generated (Dec 7, Dec 9, Dec 14, Dec 16) -> Dec 9 excluded via EXDATE, Dec 14 replaced via RECURRENCE-ID
  assert.equal(res.events.length, 3);
  const byDate = new Map(res.events.map((e) => [e.date, e]));
  assert.equal(byDate.get('2026-12-07')?.startTime, '09:00');
  assert.equal(byDate.has('2026-12-09'), false);
  assert.equal(byDate.get('2026-12-14')?.title, 'Moved Standup');
  assert.equal(byDate.get('2026-12-14')?.startTime, '11:00');
  assert.equal(byDate.get('2026-12-14')?.durationMinutes, 45);
  assert.equal(byDate.get('2026-12-16')?.startTime, '09:00');
});

test('toPublicIcsFeed strips raw secret URL and sanitizeIcsEventDocId prefixes uid_ics_', () => {
  const pub = toPublicIcsFeed({
    id: 'ics-123',
    name: 'Apple Family',
    url: 'https://p123-caldav.icloud.com/published/2/SUPER_SECRET_TOKEN',
    host: 'p123-caldav.icloud.com',
    enabled: true,
    createdAt: '2026-12-13T00:00:00Z',
    lastSyncedAt: '2026-12-13T10:00:00Z',
    lastError: null,
  });
  assert.equal('url' in pub, false);
  assert.equal(pub.host, 'p123-caldav.icloud.com');
  assert.equal(pub.name, 'Apple Family');

  const docId = sanitizeIcsEventDocId('user123', 'ics-123', 'ev-1', '2026-12-15_1030');
  assert.ok(docId.startsWith('user123_ics_'));
});

test('parseIcsCalendar enforces global iteration and occurrence budgets on oversized COUNT (H3)', () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  // 20 events each requesting COUNT=999999 starting in 2020
  for (let i = 0; i < 20; i++) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:spam-${i}`,
      'DTSTART;TZID=America/New_York:20200101T090000',
      'DTEND;TZID=America/New_York:20200101T093000',
      'RRULE:FREQ=DAILY;COUNT=999999',
      `SUMMARY:Spam ${i}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');

  const startMs = Date.now();
  const res = parseIcsCalendar(lines.join('\r\n'), {
    windowStartYmd: '2026-12-01',
    windowEndYmd: '2026-12-31',
    timeZone: 'America/New_York',
  });
  const elapsedMs = Date.now() - startMs;
  assert.ok(elapsedMs < 2000, `Expected parser budget to cap CPU time, took ${elapsedMs}ms`);
  assert.ok(res.events.length <= 500);
});

test('fetchIcsFeedText enforces end-to-end timeout across slow trickle response body (H3)', async () => {
  const fakeFetch = async () => {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('BEGIN:VCALENDAR\r\n'));
        // Never closes — simulates slowloris/trickle response body
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/calendar' },
    });
  };

  await assert.rejects(
    () =>
      fetchIcsFeedText('https://calendar.example.com/slow.ics', {
        timeoutMs: 80,
        fetchImpl: fakeFetch,
        skipDnsCheck: true,
      }),
    /Timed out/i
  );
});

test('fetchIcsFeedText rejects oversized response bodies exceeding 2 MB limit (H3)', async () => {
  const bigChunk = new Uint8Array(1024 * 1024).fill(65); // 1 MB
  const fakeFetch = async () => {
    let sent = 0;
    const stream = new ReadableStream({
      pull(controller) {
        if (sent < 3) {
          controller.enqueue(bigChunk);
          sent++;
        } else {
          controller.close();
        }
      },
    });
    return new Response(stream, { status: 200 });
  };

  await assert.rejects(
    () =>
      fetchIcsFeedText('https://calendar.example.com/huge.ics', {
        timeoutMs: 2000,
        fetchImpl: fakeFetch,
        skipDnsCheck: true,
      }),
    /too large/i
  );
});

test('evaluateIcsRateLimitWindow enforces per-UID sliding window cap (H3)', () => {
  const now = 1_700_000_000_000;
  const windowMs = 15 * 60 * 1000;
  // 10 recent attempts -> blocked
  const full = Array.from({ length: 10 }, (_, i) => now - i * 1000);
  assert.equal(evaluateIcsRateLimitWindow(full, now, windowMs, 10).allowed, false);

  // Old attempts outside window are pruned -> allowed
  const stale = Array.from({ length: 10 }, (_, i) => now - windowMs - 1000 - i * 1000);
  const res = evaluateIcsRateLimitWindow(stale, now, windowMs, 10);
  assert.equal(res.allowed, true);
  assert.deepEqual(res.nextAttempts, [now]);
});

test('parseIcsCalendar preserves today events after 2,500 past events without truncation (H3)', () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  for (let i = 0; i < 2500; i++) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:past-${i}`,
      'DTSTART:20240101T100000Z',
      'DTEND:20240101T103000Z',
      `SUMMARY:Old Event ${i}`,
      'END:VEVENT'
    );
  }
  lines.push(
    'BEGIN:VEVENT',
    'UID:today-1',
    'DTSTART;TZID=America/New_York:20261215T140000',
    'DTEND;TZID=America/New_York:20261215T150000',
    'SUMMARY:Today Important Meeting',
    'END:VEVENT',
    'END:VCALENDAR'
  );

  const res = parseIcsCalendar(lines.join('\r\n'), {
    windowStartYmd: '2026-12-01',
    windowEndYmd: '2026-12-31',
    timeZone: 'America/New_York',
  });

  assert.equal(res.truncated, false);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].uid, 'today-1');
  assert.equal(res.events[0].title, 'Today Important Meeting');
});

test('parseIcsCalendar reports truncated=true when RRULE budget is exhausted but still keeps trailing one-off events (H3)', () => {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  for (let i = 0; i < 12; i++) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:heavy-rrule-${i}`,
      'DTSTART;TZID=America/New_York:20200101T090000',
      'DTEND;TZID=America/New_York:20200101T093000',
      'RRULE:FREQ=DAILY;COUNT=1500',
      `SUMMARY:Old Count Series ${i}`,
      'END:VEVENT'
    );
  }
  lines.push(
    'BEGIN:VEVENT',
    'UID:trailing-today',
    'DTSTART;TZID=America/New_York:20261215T160000',
    'DTEND;TZID=America/New_York:20261215T163000',
    'SUMMARY:Trailing Today Event',
    'END:VEVENT',
    'END:VCALENDAR'
  );

  const res = parseIcsCalendar(lines.join('\r\n'), {
    windowStartYmd: '2026-12-01',
    windowEndYmd: '2026-12-31',
    timeZone: 'America/New_York',
  });

  assert.equal(res.truncated, true);
  assert.ok(
    res.events.some((e) => e.uid === 'trailing-today'),
    'Expected trailing one-off event to survive RRULE budget exhaustion'
  );
});

test('fetchIcsFeedText stops promptly when external AbortSignal aborts (H3)', async () => {
  const externalController = new AbortController();
  const fakeFetch = async (_url, init) => {
    return await new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  };

  setTimeout(() => externalController.abort(), 30);

  await assert.rejects(
    () =>
      fetchIcsFeedText('https://calendar.example.com/aborted.ics', {
        timeoutMs: 5000,
        fetchImpl: fakeFetch,
        skipDnsCheck: true,
        signal: externalController.signal,
      }),
    /Timed out/i
  );
});
