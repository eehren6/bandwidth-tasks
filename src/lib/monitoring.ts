import * as Sentry from '@sentry/react';
import type { ErrorEvent, Breadcrumb } from '@sentry/react';
import { isNativeAndroid } from './androidBridge';

const SENSITIVE_QUERY_KEYS = new Set([
  'code',
  'state',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'key',
  'secret',
  'title',
  'text',
  'url',
]);

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;

let monitoringInitialized = false;

export function scrubText(value: string): string {
  return value
    .replace(BEARER_RE, '$1[redacted-token]')
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(PHONE_RE, '[redacted-phone]');
}

export function scrubUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  try {
    const parsed = new URL(rawUrl, 'https://bandwidth.local');
    let mutated = false;
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[redacted]');
        mutated = true;
      }
    }
    if (!mutated) return scrubText(rawUrl);
    if (/^https?:\/\//i.test(rawUrl)) {
      return parsed.toString();
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return scrubText(rawUrl);
  }
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const next: Breadcrumb = { ...crumb };
  if (next.category === 'ui.input' || next.category === 'ui.click') {
    // Strip DOM text/innerText which may contain user task titles or note bodies
    next.message = next.category;
  } else if (typeof next.message === 'string') {
    next.message = scrubText(next.message);
  }

  if (next.data && typeof next.data === 'object') {
    const nextData: Record<string, unknown> = { ...next.data };
    for (const key of ['url', 'from', 'to']) {
      if (typeof nextData[key] === 'string') {
        nextData[key] = scrubUrl(nextData[key] as string);
      }
    }
    next.data = nextData;
  }
  return next;
}

export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  const next: ErrorEvent = { ...event };

  if (next.user) {
    next.user = {
      ...(next.user.id ? { id: next.user.id } : {}),
    };
  }

  if (typeof next.message === 'string') {
    next.message = scrubText(next.message);
  }

  if (next.request) {
    const nextReq = { ...next.request };
    if (typeof nextReq.url === 'string') {
      nextReq.url = scrubUrl(nextReq.url);
    }
    if (nextReq.headers) {
      const cleanHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(nextReq.headers)) {
        const lower = k.toLowerCase();
        if (lower === 'authorization' || lower === 'cookie' || lower === 'x-bridge-secret') {
          continue;
        }
        cleanHeaders[k] = typeof v === 'string' ? scrubText(v) : v;
      }
      nextReq.headers = cleanHeaders;
    }
    next.request = nextReq;
  }

  if (next.exception?.values) {
    next.exception = {
      ...next.exception,
      values: next.exception.values.map((val) => ({
        ...val,
        ...(typeof val.value === 'string' ? { value: scrubText(val.value) } : {}),
      })),
    };
  }

  if (Array.isArray(next.breadcrumbs)) {
    next.breadcrumbs = next.breadcrumbs.map(scrubBreadcrumb);
  }

  return next;
}

export function initMonitoring(): boolean {
  if (monitoringInitialized) return true;
  const dsn = (import.meta.env.VITE_SENTRY_DSN || '').trim();
  if (!dsn) return false;

  const buildId = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : 'local';
  const buildTime = typeof __APP_BUILD_TIME__ === 'string' ? __APP_BUILD_TIME__ : '';
  const platform = isNativeAndroid() ? 'android-webview' : 'web-pwa';

  Sentry.init({
    dsn,
    release: `bandwidth@${buildId}`,
    environment: import.meta.env.MODE || 'production',
    tracesSampleRate: 0,
    ignoreErrors: [
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications.',
      'AbortError',
    ],
    initialScope: {
      tags: {
        platform,
        ...(buildTime ? { buildTime } : {}),
      },
    },
    beforeSend(event) {
      return scrubSentryEvent(event);
    },
  });

  monitoringInitialized = true;
  return true;
}

export function setMonitoringUser(uid: string | null): void {
  if (!monitoringInitialized) return;
  Sentry.setUser(uid ? { id: uid } : null);
}

export function captureAppError(
  error: unknown,
  context?: Record<string, unknown>
): void {
  if (!monitoringInitialized) return;
  Sentry.withScope((scope) => {
    if (context) {
      for (const [k, v] of Object.entries(context)) {
        scope.setExtra(k, typeof v === 'string' ? scrubText(v) : v);
      }
    }
    Sentry.captureException(error);
  });
}
