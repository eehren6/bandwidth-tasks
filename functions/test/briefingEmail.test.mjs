import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMorningBriefingEmail,
  hasBriefingBeenSentForDate,
  isValidRecipientEmail,
  resolveVerifiedBriefingRecipient,
  sendMorningBriefingEmail,
} from '../lib/briefingEmail.js';

test('isValidRecipientEmail validates addresses and rejects CRLF header injection', () => {
  assert.equal(isValidRecipientEmail('user@example.com'), true);
  assert.equal(isValidRecipientEmail('  user+tag@sub.example.co  '), true);
  assert.equal(isValidRecipientEmail('not-an-email'), false);
  assert.equal(isValidRecipientEmail(''), false);
  assert.equal(isValidRecipientEmail('victim@example.com\r\nBcc: evil@attacker.com'), false);
});

test('buildMorningBriefingEmail escapes HTML and builds plain-text fallback', () => {
  const built = buildMorningBriefingEmail({
    headlineTitle: 'Good morning, <Alex>! 1 task today',
    metricName: 'Bandwidth',
    todayStr: '2026-12-16',
    yesterdayDoneCount: 3,
    todayOpen: [{ title: 'Review <script>alert(1)</script>', scheduledTime: '10:00' }],
    overdueOpenCount: 1,
    upcomingOpen: [{ title: 'Dentist & Checkup', scheduledDate: '2026-12-18' }],
  });

  assert.equal(built.subject, 'Good morning, <Alex>! 1 task today');
  assert.ok(!built.html.includes('<script>'));
  assert.ok(built.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(built.html.includes('Dentist &amp; Checkup'));
  assert.ok(built.text.includes('Review <script>alert(1)</script> (10:00)'));
  assert.ok(built.text.includes('You completed 3 tasks yesterday.'));
});

test('sendMorningBriefingEmail uses SMTP transport when configured', async () => {
  const sentCalls = [];
  const mockTransport = {
    async sendMail(msg) {
      sentCalls.push(msg);
    },
  };

  const email = buildMorningBriefingEmail({
    headlineTitle: 'Good morning!',
    metricName: 'Bandwidth',
    todayStr: '2026-12-16',
    yesterdayDoneCount: 0,
    todayOpen: [],
    overdueOpenCount: 0,
    upcomingOpen: [],
  });

  const res = await sendMorningBriefingEmail({
    to: 'member@example.com',
    email,
    smtpTransport: mockTransport,
    smtpFrom: 'Bandwidth <sender@gmail.com>',
  });

  assert.equal(res.ok, true);
  assert.equal(res.provider, 'smtp');
  assert.equal(sentCalls.length, 1);
  assert.equal(sentCalls[0].to, 'member@example.com');
  assert.equal(sentCalls[0].from, 'Bandwidth <sender@gmail.com>');
});

test('sendMorningBriefingEmail returns error cleanly when no provider is configured or recipient is invalid', async () => {
  const email = buildMorningBriefingEmail({
    headlineTitle: 'Good morning!',
    metricName: 'Bandwidth',
    todayStr: '2026-12-16',
    yesterdayDoneCount: 0,
    todayOpen: [],
    overdueOpenCount: 0,
    upcomingOpen: [],
  });

  const noConfig = await sendMorningBriefingEmail({
    to: 'member@example.com',
    email,
  });
  assert.equal(noConfig.ok, false);
  assert.equal(noConfig.provider, 'none');

  const badEmail = await sendMorningBriefingEmail({
    to: 'bad\nemail@example.com',
    email,
  });
  assert.equal(badEmail.ok, false);
});

test('resolveVerifiedBriefingRecipient requires emailVerified === true and rejects unverified or spoofed addresses (H1)', () => {
  assert.equal(
    resolveVerifiedBriefingRecipient({ email: 'verified@example.com', emailVerified: true }),
    'verified@example.com'
  );
  assert.equal(
    resolveVerifiedBriefingRecipient({ email: 'unverified@example.com', emailVerified: false }),
    null
  );
  assert.equal(
    resolveVerifiedBriefingRecipient({ email: 'missingflag@example.com' }),
    null
  );
  assert.equal(
    resolveVerifiedBriefingRecipient({ email: 'bad\r\n@example.com', emailVerified: true }),
    null
  );
  assert.equal(resolveVerifiedBriefingRecipient(null), null);
});

test('hasBriefingBeenSentForDate blocks same-day and backward timezone oscillation (H1)', () => {
  assert.equal(hasBriefingBeenSentForDate(undefined, '2026-12-30'), false);
  assert.equal(hasBriefingBeenSentForDate('2026-12-29', '2026-12-30'), false);
  assert.equal(hasBriefingBeenSentForDate('2026-12-30', '2026-12-30'), true);
  // Attacker flips timezone from UTC+14 (2026-12-31) back to UTC-11 (2026-12-30)
  assert.equal(hasBriefingBeenSentForDate('2026-12-31', '2026-12-30'), true);
});
