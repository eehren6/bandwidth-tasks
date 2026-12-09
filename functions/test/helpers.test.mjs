import test from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml,
  getLocalDateAndMinutes,
  parseTargetMinutes,
  secretsEqual,
  shiftDateString,
} from '../lib/helpers.js';

test('secretsEqual uses constant-time equality and rejects empty or mismatched secrets', () => {
  assert.equal(secretsEqual('abc123', 'abc123'), true);
  assert.equal(secretsEqual('abc123', 'abc124'), false);
  assert.equal(secretsEqual('abc123', 'abc1234'), false);
  assert.equal(secretsEqual('', ''), false);
  assert.equal(secretsEqual('abc', ''), false);
});

test('parseTargetMinutes parses HH:MM and defaults safely on invalid values', () => {
  assert.equal(parseTargetMinutes('09:00'), 540);
  assert.equal(parseTargetMinutes('7:30'), 450);
  assert.equal(parseTargetMinutes('23:59'), 23 * 60 + 59);
  assert.equal(parseTargetMinutes('invalid'), 540);
  assert.equal(parseTargetMinutes(undefined), 540);
});

test('shiftDateString shifts calendar dates across month and year boundaries', () => {
  assert.equal(shiftDateString('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDateString('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftDateString('2026-12-31', 1), '2027-01-01');
});

test('getLocalDateAndMinutes formats timezones and falls back cleanly on invalid timezone', () => {
  const sample = new Date('2026-05-12T15:30:00.000Z');
  assert.deepEqual(getLocalDateAndMinutes(sample, 'UTC'), {
    dateStr: '2026-05-12',
    minutes: 15 * 60 + 30,
  });
  assert.deepEqual(getLocalDateAndMinutes(sample, 'Not/A_Zone'), {
    dateStr: '2026-05-12',
    minutes: 15 * 60 + 30,
  });
});

test('escapeHtml escapes HTML entities', () => {
  assert.equal(
    escapeHtml('<script>alert("x&y")</script>'),
    '&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;'
  );
});
