import * as crypto from 'crypto';
import type * as admin from 'firebase-admin';
import { escapeHtml } from './helpers';
import {
  CALENDAR_API_BASE,
  GOOGLE_TOKEN_URL,
  type AvailableCalendarInfo,
  type CalendarSecretDoc,
  type GoogleCalendarListItem,
} from './calendarTypes';

/**
 * Firebase Hosting strips all cookies except `__session` when forwarding
 * Hosting rewrites (`/api/gcal-oauth-callback`) to Cloud Functions.
 */
export const OAUTH_BIND_COOKIE_NAME = '__session';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashesEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function buildDeterministicGoogleEventId(taskId: string): string {
  // Google Calendar event IDs require base32hex characters only: [a-v0-9], length 5..1024.
  // Prefix 'b' + 32 lowercase hex chars ([0-9a-f]) is strictly within [a-v0-9].
  return `b${crypto.createHash('sha256').update(taskId, 'utf8').digest('hex').slice(0, 32)}`;
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader || !name) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const raw = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export function buildOAuthResultCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function getRedirectUri(): string {
  if (process.env.GOOGLE_OAUTH_REDIRECT_URI) {
    return process.env.GOOGLE_OAUTH_REDIRECT_URI;
  }
  const projectId = process.env.GCLOUD_PROJECT || 'bandwidth-tasks-app';
  return `https://${projectId}.web.app/api/gcal-oauth-callback`;
}

export function signState(payload: Record<string, unknown>, secret: string): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyState(
  state: string,
  secret: string,
  nowMs: number = Date.now()
): Record<string, unknown> | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Record<string, unknown>;
    if (typeof parsed.exp !== 'number' || nowMs > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function refreshAccessToken(
  db: admin.firestore.Firestore,
  uid: string,
  secretDoc: CalendarSecretDoc,
  clientId: string,
  clientSecret: string
): Promise<string> {
  if (secretDoc.accessToken && Date.now() < secretDoc.expiresAt - 120_000) {
    return secretDoc.accessToken;
  }
  if (!secretDoc.refreshToken) {
    throw new Error('NO_REFRESH_TOKEN');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: secretDoc.refreshToken,
    grant_type: 'refresh_token',
  });

  const resp = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    if (resp.status === 400 && errText.includes('invalid_grant')) {
      // Refresh token was revoked by user; mark disconnected cleanly
      await db.collection('calendarSecrets').doc(uid).delete().catch(() => undefined);
      await db
        .collection('users')
        .doc(uid)
        .set({ calendarBackendConnected: false, calendarSyncEnabled: false }, { merge: true })
        .catch(() => undefined);
      throw new Error('GOOGLE_TOKEN_REVOKED');
    }
    throw new Error(`Google token refresh failed (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Google token refresh did not return an access_token');
  }

  const expiresAt = Date.now() + (data.expires_in || 3500) * 1000;
  await db.collection('calendarSecrets').doc(uid).set(
    {
      accessToken: data.access_token,
      expiresAt,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  return data.access_token;
}

export async function getValidAccessTokenForUser(
  db: admin.firestore.Firestore,
  uid: string,
  clientId: string,
  clientSecret: string
): Promise<string | null> {
  const snap = await db.collection('calendarSecrets').doc(uid).get();
  if (!snap.exists) return null;
  const secretDoc = snap.data() as CalendarSecretDoc;
  if (!secretDoc.refreshToken && !secretDoc.accessToken) return null;
  return refreshAccessToken(db, uid, secretDoc, clientId, clientSecret);
}

export async function calendarApiFetch<T>(
  accessToken: string,
  path: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${CALENDAR_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`Google Calendar API (${res.status}): ${text.slice(0, 180)}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) {
    return {} as T;
  }
  return (await res.json()) as T;
}

export async function fetchUserCalendarList(accessToken: string): Promise<AvailableCalendarInfo[]> {
  const resp = await calendarApiFetch<{ items?: GoogleCalendarListItem[] }>(
    accessToken,
    '/users/me/calendarList?showHidden=false'
  );
  const items = Array.isArray(resp.items) ? resp.items : [];
  return items
    .filter((c) => c.id && !c.deleted && !c.hidden)
    .map((c) => ({
      id: c.primary ? 'primary' : c.id,
      summary: (c.summaryOverride || c.summary || c.id).trim(),
      primary: Boolean(c.primary),
      ...(c.backgroundColor ? { backgroundColor: c.backgroundColor } : {}),
      ...(c.accessRole ? { accessRole: c.accessRole } : {}),
    }))
    .sort((a, b) => {
      if (a.primary && !b.primary) return -1;
      if (!a.primary && b.primary) return 1;
      return a.summary.localeCompare(b.summary);
    });
}

export function renderOAuthResultHtml(
  title: string,
  message: string,
  success: boolean,
  cspNonce?: string,
  postMessageType = 'BANDWIDTH_GCAL_OAUTH_DONE'
): string {
  const accent = success ? '#1a73e8' : '#b3261e';
  const appUrl = `https://${process.env.GCLOUD_PROJECT || 'bandwidth-tasks-app'}.web.app/`;
  const appOrigin = new URL(appUrl).origin;
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const nonceAttr = cspNonce ? ` nonce="${escapeHtml(cspNonce)}"` : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style${nonceAttr}>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8f9fa; color: #1f1f1f; padding: 20px; }
    .card { background: #fff; border-radius: 16px; padding: 28px 24px; max-width: 420px; width: 100%; box-shadow: 0 4px 20px rgba(0,0,0,0.08); text-align: center; }
    h1 { font-size: 20px; margin: 0 0 10px; color: ${accent}; }
    p { font-size: 14px; color: #5f6368; line-height: 1.5; margin: 0 0 20px; }
    .btn { display: inline-block; background: ${accent}; color: #fff; text-decoration: none; padding: 10px 20px; border-radius: 999px; font-weight: 600; font-size: 14px; border: none; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeMessage}</p>
    <a id="return-btn" class="btn" href="${escapeHtml(appUrl)}">Return to Bandwidth</a>
  </div>
  <script${nonceAttr}>
    (function() {
      var btn = document.getElementById('return-btn');
      if (btn) {
        btn.addEventListener('click', function(ev) {
          if (window.opener) {
            ev.preventDefault();
            window.close();
          }
        });
      }
      try {
        if (window.opener) {
          window.opener.postMessage({ type: ${JSON.stringify(postMessageType)}, success: ${success ? 'true' : 'false'} }, ${JSON.stringify(appOrigin)});
          ${success ? 'setTimeout(function() { try { window.close(); } catch (e) {} }, 1200);' : ''}
        } else if (${success ? 'true' : 'false'}) {
          setTimeout(function() { window.location.replace(${JSON.stringify(appUrl)}); }, 1500);
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;
}
