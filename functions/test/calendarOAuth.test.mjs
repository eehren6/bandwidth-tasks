import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicGoogleEventId,
  buildOAuthResultCsp,
  getRedirectUri,
  hashesEqual,
  OAUTH_BIND_COOKIE_NAME,
  parseCookieValue,
  renderOAuthResultHtml,
  sha256Hex,
  signState,
  verifyState,
} from '../lib/calendarOAuth.js';

test('signState and verifyState round-trip valid tokens and reject tampering or expiry', () => {
  const secret = 'super-secret-hmac-key';
  const now = 1_700_000_000_000;
  const token = signState({ uid: 'user-123', tz: 'America/New_York', exp: now + 60_000 }, secret);

  // Valid within expiry
  const verified = verifyState(token, secret, now + 10_000);
  assert.deepEqual(verified, { uid: 'user-123', tz: 'America/New_York', exp: now + 60_000 });

  // Expired token rejected
  assert.equal(verifyState(token, secret, now + 60_001), null);

  // Wrong secret rejected
  assert.equal(verifyState(token, 'wrong-secret', now + 10_000), null);

  // Tampered payload rejected
  const [payloadPart, sigPart] = token.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ uid: 'attacker', exp: now + 60_000 }),
    'utf8'
  ).toString('base64url');
  assert.equal(verifyState(`${tamperedPayload}.${sigPart}`, secret, now + 10_000), null);

  // Tampered signature / malformed state rejected
  assert.equal(verifyState(`${payloadPart}.invalidSig`, secret, now + 10_000), null);
  assert.equal(verifyState('not-a-valid-state', secret, now + 10_000), null);
});

test('getRedirectUri uses env override or default project hosting rewrite', () => {
  const prevRedirect = process.env.GOOGLE_OAUTH_REDIRECT_URI;
  const prevProject = process.env.GCLOUD_PROJECT;
  try {
    delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
    delete process.env.GCLOUD_PROJECT;
    assert.equal(getRedirectUri(), 'https://bandwidth-tasks-app.web.app/api/gcal-oauth-callback');

    process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://custom.example.com/callback';
    assert.equal(getRedirectUri(), 'https://custom.example.com/callback');
  } finally {
    if (prevRedirect === undefined) delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
    else process.env.GOOGLE_OAUTH_REDIRECT_URI = prevRedirect;
    if (prevProject === undefined) delete process.env.GCLOUD_PROJECT;
    else process.env.GCLOUD_PROJECT = prevProject;
  }
});

test('renderOAuthResultHtml renders success/error states, escapes XSS, and binds CSP nonce + origin', () => {
  const nonce = 'testNonce123';
  const okHtml = renderOAuthResultHtml('Connected', 'Sync is active.', true, nonce);
  assert.match(okHtml, /#1a73e8/);
  assert.match(okHtml, /BANDWIDTH_GCAL_OAUTH_DONE/);
  assert.match(okHtml, /success: true/);
  assert.match(okHtml, /<script nonce="testNonce123">/);
  assert.match(okHtml, /<style nonce="testNonce123">/);
  assert.doesNotMatch(okHtml, /onclick=/);
  assert.doesNotMatch(okHtml, /postMessage\([^)]*'\*'/);
  assert.match(okHtml, /"https:\/\/bandwidth-tasks-app\.web\.app"/);

  const errHtml = renderOAuthResultHtml(
    'Failed <script>alert(1)</script>',
    'Google returned: "><img src=x onerror=alert(2)>',
    false,
    nonce
  );
  assert.match(errHtml, /#b3261e/);
  assert.match(errHtml, /success: false/);
  assert.doesNotMatch(errHtml, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(errHtml, /<img src=x/);
  assert.match(errHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(errHtml, /&quot;&gt;&lt;img src=x onerror=alert\(2\)&gt;/);
});

test('buildOAuthResultCsp, parseCookieValue, and hash comparisons enforce session binding', () => {
  const csp = buildOAuthResultCsp('abc123');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-abc123'/);
  assert.match(csp, /frame-ancestors 'none'/);

  assert.equal(OAUTH_BIND_COOKIE_NAME, '__session');
  assert.equal(parseCookieValue('foo=bar; __session=tok_99; other=1', OAUTH_BIND_COOKIE_NAME), 'tok_99');
  assert.equal(parseCookieValue('foo=bar; bw_gcal_oauth=tok_42; other=1', 'bw_gcal_oauth'), 'tok_42');
  assert.equal(parseCookieValue('bw_gcal_oauth=%E0%A4%A', 'bw_gcal_oauth'), '%E0%A4%A');
  assert.equal(parseCookieValue('foo=bar', 'bw_gcal_oauth'), null);
  assert.equal(parseCookieValue(undefined, 'bw_gcal_oauth'), null);

  // Google Calendar event IDs must strictly use base32hex characters [a-v0-9]
  const evId = buildDeterministicGoogleEventId('task-abc-123');
  assert.match(evId, /^[a-v0-9]{5,1024}$/);
  assert.equal(evId, buildDeterministicGoogleEventId('task-abc-123'));
  assert.notEqual(evId, buildDeterministicGoogleEventId('task-abc-124'));

  const h1 = sha256Hex('secret-browser-token');
  const h2 = sha256Hex('secret-browser-token');
  const h3 = sha256Hex('other-token');
  assert.equal(hashesEqual(h1, h2), true);
  assert.equal(hashesEqual(h1, h3), false);
  assert.equal(hashesEqual('', h1), false);
});
