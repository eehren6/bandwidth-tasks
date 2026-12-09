import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getRedirectUri,
  renderOAuthResultHtml,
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

test('renderOAuthResultHtml renders success and error states', () => {
  const okHtml = renderOAuthResultHtml('Connected', 'Sync is active.', true);
  assert.match(okHtml, /#1a73e8/);
  assert.match(okHtml, /BANDWIDTH_GCAL_OAUTH_DONE/);
  assert.match(okHtml, /success: true/);

  const errHtml = renderOAuthResultHtml('Failed', 'Could not connect.', false);
  assert.match(errHtml, /#b3261e/);
  assert.match(errHtml, /success: false/);
});
