import * as crypto from 'node:crypto';
import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import * as admin from 'firebase-admin';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FUTURE_DAYS_WINDOW, MAX_BATCH_OPS, PAST_DAYS_WINDOW } from './calendarTypes';
import { getLocalDateTimeParts, getUserTimeZone, shiftDateYmd } from './calendarMapping';
import {
  isPrivateOrReservedIp,
  normalizeAndValidateIcsUrl,
  parseIcsCalendar,
} from './icsParser';

export interface IcsFeedSecret {
  id: string;
  name: string;
  url: string;
  host: string;
  enabled: boolean;
  createdAt: string;
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

export interface IcsFeedPublicInfo {
  id: string;
  name: string;
  host: string;
  enabled: boolean;
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

const MAX_ICS_FEEDS_PER_USER = 5;
const MAX_REDIRECT_HOPS = 3;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_ICS_BYTES = 2 * 1024 * 1024; // 2 MB
const ICS_SYNC_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const ICS_SYNC_RATE_LIMIT_MAX_ATTEMPTS = 10;

export function evaluateIcsRateLimitWindow(
  rawAttempts: unknown,
  nowMs: number,
  windowMs: number = ICS_SYNC_RATE_LIMIT_WINDOW_MS,
  maxAttempts: number = ICS_SYNC_RATE_LIMIT_MAX_ATTEMPTS
): { allowed: boolean; nextAttempts: number[] } {
  const list = Array.isArray(rawAttempts) ? rawAttempts : [];
  const recent = list.filter(
    (ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts < windowMs && ts <= nowMs + 60_000
  );
  if (recent.length >= maxAttempts) {
    return { allowed: false, nextAttempts: recent };
  }
  return { allowed: true, nextAttempts: [...recent, nowMs] };
}

async function enforceIcsSyncRateLimit(
  db: FirebaseFirestore.Firestore,
  uid: string
): Promise<void> {
  const rateRef = db.collection('icsSyncRateLimits').doc(uid);
  const nowMs = Date.now();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const { allowed, nextAttempts } = evaluateIcsRateLimitWindow(snap.data()?.attempts, nowMs);
    if (!allowed) {
      throw new HttpsError(
        'resource-exhausted',
        'Too many calendar feed sync requests. Please wait a few minutes and try again.'
      );
    }
    tx.set(rateRef, { attempts: nextAttempts, updatedAt: new Date(nowMs).toISOString() });
  });
}

export function toPublicIcsFeed(feed: IcsFeedSecret): IcsFeedPublicInfo {
  return {
    id: feed.id,
    name: feed.name,
    host: feed.host,
    enabled: feed.enabled,
    lastSyncedAt: feed.lastSyncedAt ?? null,
    lastError: feed.lastError ?? null,
  };
}

export function sanitizeIcsEventDocId(
  uid: string,
  feedId: string,
  eventUid: string,
  occurrenceKey: string
): string {
  const feedHash = crypto.createHash('sha1').update(feedId).digest('hex').slice(0, 8);
  const eventHash = crypto
    .createHash('sha1')
    .update(`${eventUid}::${occurrenceKey}`)
    .digest('hex')
    .slice(0, 16);
  return `${uid}_ics_${feedHash}_${eventHash}`;
}

async function assertPublicHostDns(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Private IP calendar URLs are not allowed.');
    }
    return;
  }

  let records: Array<{ address: string }>;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve calendar host "${hostname}".`);
  }

  if (!records || records.length === 0) {
    throw new Error(`Calendar host "${hostname}" did not resolve to any address.`);
  }

  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error('Calendar URL resolved to a private or restricted network address.');
    }
  }
}

export async function readResponseTextWithLimit(
  resp: Response,
  maxBytes: number,
  signal?: AbortSignal
): Promise<string> {
  if (signal?.aborted) {
    throw new Error('Timed out reading the calendar feed.');
  }
  const contentLengthHeader = resp.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (!Number.isNaN(declared) && declared > maxBytes) {
      throw new Error('Calendar feed is too large (exceeds 2 MB limit).');
    }
  }

  if (!resp.body) {
    const text = await resp.text();
    if (signal?.aborted) {
      throw new Error('Timed out reading the calendar feed.');
    }
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('Calendar feed is too large (exceeds 2 MB limit).');
    }
    return text;
  }

  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) {
        throw new Error('Timed out reading the calendar feed.');
      }
      const { done, value } = await reader.read();
      if (signal?.aborted) {
        throw new Error('Timed out reading the calendar feed.');
      }
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error('Calendar feed is too large (exceeds 2 MB limit).');
        }
        chunks.push(value);
      }
    }
  } catch (err) {
    if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') {
      throw new Error('Timed out reading the calendar feed.');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/**
 * Safely fetches an external `.ics` / `webcal://` feed with SSRF protection:
 * - Normalizes webcal:// to https:// and requires HTTPS
 * - Resolves DNS and blocks private/loopback/metadata IPs on every hop
 * - Enforces manual redirect limit (3 hops), single end-to-end 10s deadline
 *   spanning fetch + body stream reading (H3), and 2 MB body cap
 */
export async function fetchIcsFeedText(
  rawUrl: string,
  options?: { timeoutMs?: number; fetchImpl?: typeof fetch; skipDnsCheck?: boolean; signal?: AbortSignal }
): Promise<{ text: string; host: string; normalizedUrl: string }> {
  let currentUrl = rawUrl;
  let initialNormalizedUrl = '';
  let initialHost = '';
  const timeoutMs = options?.timeoutMs ?? FETCH_TIMEOUT_MS;
  const doFetch = options?.fetchImpl ?? fetch;

  // H3: Single end-to-end AbortController spanning redirects, fetch headers, AND body read
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const externalSignal = options?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      if (controller.signal.aborted) {
        throw new Error('Timed out fetching the calendar feed.');
      }
      const validation = normalizeAndValidateIcsUrl(currentUrl);
      if (!validation.ok) {
        throw new Error(validation.error);
      }
      if (hop === 0) {
        initialNormalizedUrl = validation.normalizedUrl;
        initialHost = validation.host;
      }

      if (!options?.skipDnsCheck) {
        await assertPublicHostDns(validation.host);
      }

      let resp: Response;
      try {
        resp = await doFetch(validation.normalizedUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Bandwidth-Calendar-Sync/1.0',
            Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1',
          },
        });
      } catch (err) {
        if (controller.signal.aborted || (err as { name?: string })?.name === 'AbortError') {
          throw new Error('Timed out fetching the calendar feed.');
        }
        throw new Error('Could not reach the calendar feed URL.');
      }

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location || hop === MAX_REDIRECT_HOPS) {
          throw new Error('Calendar feed redirected too many times.');
        }
        currentUrl = new URL(location, validation.normalizedUrl).toString();
        continue;
      }

      if (!resp.ok) {
        throw new Error(`Calendar feed returned HTTP ${resp.status}. Make sure Public Calendar sharing is enabled.`);
      }

      const text = await readResponseTextWithLimit(resp, MAX_ICS_BYTES, controller.signal);
      if (!text.includes('BEGIN:VCALENDAR')) {
        throw new Error('The link did not return a valid .ics calendar file. Check that you copied the Public Calendar link.');
      }

      return { text, host: initialHost, normalizedUrl: initialNormalizedUrl };
    }

    throw new Error('Could not fetch calendar feed.');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function commitInChunks(
  db: FirebaseFirestore.Firestore,
  ops: Array<(batch: FirebaseFirestore.WriteBatch) => void>,
  signal?: AbortSignal
): Promise<void> {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    if (signal?.aborted) {
      throw new Error('Per-user ICS sync aborted before committing batch.');
    }
    const batch = db.batch();
    for (const op of ops.slice(i, i + MAX_BATCH_OPS)) {
      op(batch);
    }
    await batch.commit();
  }
}

async function getActiveUserHousehold(
  db: FirebaseFirestore.Firestore,
  uid: string
): Promise<{ user: Record<string, unknown>; householdId: string }> {
  const userSnap = await db.collection('users').doc(uid).get();
  if (!userSnap.exists) {
    throw new Error('User profile not found');
  }
  const user = (userSnap.data() || {}) as Record<string, unknown>;
  const rawHouseholdId = typeof user.householdId === 'string' ? user.householdId.trim() : '';
  const hhSnap = rawHouseholdId ? await db.collection('households').doc(rawHouseholdId).get() : null;
  const hhMembers: string[] = Array.isArray(hhSnap?.data()?.memberUids)
    ? (hhSnap!.data()!.memberUids as string[])
    : [];
  if (!rawHouseholdId || !hhMembers.includes(uid)) {
    throw new Error('User is not an active member of their configured workspace');
  }
  return { user, householdId: rawHouseholdId };
}

function readStoredIcsFeeds(secretData: Record<string, unknown> | undefined): IcsFeedSecret[] {
  if (!secretData || !Array.isArray(secretData.icsFeeds)) return [];
  return (secretData.icsFeeds as unknown[])
    .filter((f): f is IcsFeedSecret => Boolean(f && typeof f === 'object' && typeof (f as IcsFeedSecret).id === 'string' && typeof (f as IcsFeedSecret).url === 'string'))
    .map((f) => ({
      id: f.id,
      name: typeof f.name === 'string' && f.name.trim() ? f.name.trim() : 'Apple Calendar',
      url: f.url,
      host: typeof f.host === 'string' ? f.host : '',
      enabled: f.enabled !== false,
      createdAt: typeof f.createdAt === 'string' ? f.createdAt : new Date().toISOString(),
      lastSyncedAt: typeof f.lastSyncedAt === 'string' ? f.lastSyncedAt : null,
      lastError: typeof f.lastError === 'string' ? f.lastError : null,
    }));
}

/**
 * Syncs all enabled `.ics` / `webcal://` calendar feeds for a user into `calendarEvents`
 * with `source: 'ics'`, without touching Google Calendar events.
 */
export async function syncUserIcsFeeds(
  uid: string,
  overrideTimezone?: string,
  options?: { signal?: AbortSignal }
): Promise<{
  feedCount: number;
  eventCount: number;
  lastSyncedAt: string;
  feeds: IcsFeedPublicInfo[];
}> {
  const signal = options?.signal;
  if (signal?.aborted) {
    throw new Error('Per-user scheduled ICS sync deadline exceeded');
  }
  const db = admin.firestore();
  const { user, householdId } = await getActiveUserHousehold(db, uid);
  const timeZone = overrideTimezone?.trim() || getUserTimeZone(user);
  const defaultComplexity =
    (user.bandwidth as Record<string, unknown> | undefined)?.defaultCalendarComplexity || 'medium';

  const secretRef = db.collection('calendarSecrets').doc(uid);
  const secretSnap = await secretRef.get();
  const storedFeeds = readStoredIcsFeeds(secretSnap.exists ? secretSnap.data() : undefined);

  const now = new Date();
  const nowIso = now.toISOString();
  const { dateStr: todayStr } = getLocalDateTimeParts(now, timeZone);
  const startDateStr = shiftDateYmd(todayStr, -PAST_DAYS_WINDOW);
  const endDateStr = shiftDateYmd(todayStr, FUTURE_DAYS_WINDOW);

  // Load existing calendarEvents for this user to preserve complexity & excludeFromBandwidth overrides
  const existingEventsSnap = await db
    .collection('calendarEvents')
    .where('uid', '==', uid)
    .get();
  const existingById = new Map<string, FirebaseFirestore.DocumentData>();
  existingEventsSnap.docs.forEach((d) => existingById.set(d.id, d.data()));

  const enabledFeedIds = new Set<string>();
  const succeededFeedIds = new Set<string>();
  const nextIcsEvents = new Map<string, Record<string, unknown>>();
  const updatedFeeds: IcsFeedSecret[] = [];

  for (const feed of storedFeeds) {
    if (signal?.aborted) {
      throw new Error('Per-user scheduled ICS sync deadline exceeded');
    }
    if (!feed.enabled) {
      updatedFeeds.push(feed);
      continue;
    }
    enabledFeedIds.add(feed.id);
    try {
      const { text } = await fetchIcsFeedText(feed.url, { signal });
      const parsed = parseIcsCalendar(text, {
        windowStartYmd: startDateStr,
        windowEndYmd: endDateStr,
        timeZone,
      });

      const resolvedName = feed.name || parsed.calendarName || 'Calendar Feed';
      for (const ev of parsed.events) {
        const docId = sanitizeIcsEventDocId(uid, feed.id, ev.uid, ev.occurrenceKey);
        const existing = existingById.get(docId);
        nextIcsEvents.set(docId, {
          id: docId,
          uid,
          householdId,
          date: ev.date,
          startTime: ev.startTime,
          endTime: ev.endTime,
          durationMinutes: ev.durationMinutes,
          title: ev.title,
          complexity: existing?.complexity || defaultComplexity,
          excludeFromBandwidth: existing?.excludeFromBandwidth ?? false,
          calendarName: resolvedName,
          calendarId: feed.id,
          source: 'ics',
          feedId: feed.id,
          isAppManagedTask: false,
          googleEventId: null,
          htmlLink: ev.htmlLink ?? null,
        });
      }

      succeededFeedIds.add(feed.id);
      updatedFeeds.push({
        ...feed,
        name: resolvedName,
        lastSyncedAt: nowIso,
        lastError: parsed.truncated
          ? 'Calendar feed was partially truncated due to size or recurrence limits.'
          : null,
      });
    } catch (err) {
      if (signal?.aborted) {
        throw new Error('Per-user scheduled ICS sync deadline exceeded');
      }
      const errMsg = err instanceof Error ? err.message : 'Failed to sync calendar feed';
      updatedFeeds.push({
        ...feed,
        lastError: errMsg.slice(0, 200),
      });
    }
  }

  if (signal?.aborted) {
    throw new Error('Per-user scheduled ICS sync deadline exceeded');
  }

  // Diff ONLY ICS-sourced calendarEvents; never touch Google Calendar events
  const writeOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const [docId, oldEv] of existingById.entries()) {
    if (oldEv.source !== 'ics') continue;
    const oldFeedId = typeof oldEv.feedId === 'string' ? oldEv.feedId : '';
    const oldDate = String(oldEv.date || '');
    const feedRemovedOrDisabled = !oldFeedId || !enabledFeedIds.has(oldFeedId);
    const staleInWindow =
      succeededFeedIds.has(oldFeedId) &&
      oldDate >= startDateStr &&
      oldDate <= endDateStr &&
      !nextIcsEvents.has(docId);

    if (feedRemovedOrDisabled || staleInWindow) {
      writeOps.push((batch) => batch.delete(db.collection('calendarEvents').doc(docId)));
    }
  }

  for (const [docId, evData] of nextIcsEvents.entries()) {
    writeOps.push((batch) => batch.set(db.collection('calendarEvents').doc(docId), evData));
  }

  const publicFeeds = updatedFeeds.map(toPublicIcsFeed);

  writeOps.push((batch) =>
    batch.set(
      secretRef,
      {
        icsFeeds: updatedFeeds,
        updatedAt: nowIso,
      },
      { merge: true }
    )
  );

  writeOps.push((batch) =>
    batch.set(
      db.collection('users').doc(uid),
      {
        icsCalendarFeeds: publicFeeds,
        lastCalendarSyncAt: nowIso,
        ...(overrideTimezone?.trim() ? { timezone: overrideTimezone.trim() } : {}),
      },
      { merge: true }
    )
  );

  await commitInChunks(db, writeOps, signal);

  return {
    feedCount: succeededFeedIds.size,
    eventCount: nextIcsEvents.size,
    lastSyncedAt: nowIso,
    feeds: publicFeeds,
  };
}

/**
 * Callable: Add a new Apple / external `.ics` (`webcal://` or `https://`) calendar feed.
 */
export const addIcsCalendarFeed = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in first to add a calendar feed.');
  }
  const uid = request.auth.uid;
  const rawUrl = typeof request.data?.url === 'string' ? request.data.url.trim() : '';
  const customName = typeof request.data?.name === 'string' ? request.data.name.trim().slice(0, 80) : '';
  const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;

  const validation = normalizeAndValidateIcsUrl(rawUrl);
  if (!validation.ok) {
    throw new HttpsError('invalid-argument', validation.error);
  }

  const db = admin.firestore();
  await enforceIcsSyncRateLimit(db, uid);
  try {
    await getActiveUserHousehold(db, uid);
  } catch (err) {
    throw new HttpsError('failed-precondition', err instanceof Error ? err.message : 'Workspace not ready.');
  }

  const secretRef = db.collection('calendarSecrets').doc(uid);
  const secretSnap = await secretRef.get();
  const existingFeeds = readStoredIcsFeeds(secretSnap.exists ? secretSnap.data() : undefined);

  if (existingFeeds.length >= MAX_ICS_FEEDS_PER_USER) {
    throw new HttpsError(
      'resource-exhausted',
      `You can connect up to ${MAX_ICS_FEEDS_PER_USER} external calendar feeds.`
    );
  }

  if (existingFeeds.some((f) => f.url === validation.normalizedUrl)) {
    throw new HttpsError('already-exists', 'This calendar feed is already connected.');
  }

  // Verify the URL is reachable and valid .ics before saving
  let fetched: { text: string; host: string; normalizedUrl: string };
  try {
    fetched = await fetchIcsFeedText(validation.normalizedUrl);
  } catch (err) {
    throw new HttpsError(
      'invalid-argument',
      err instanceof Error ? err.message : 'Could not load calendar feed.'
    );
  }

  const nowIso = new Date().toISOString();
  const { dateStr: todayStr } = getLocalDateTimeParts(new Date(), tz || 'UTC');
  const preview = parseIcsCalendar(fetched.text, {
    windowStartYmd: shiftDateYmd(todayStr, -PAST_DAYS_WINDOW),
    windowEndYmd: shiftDateYmd(todayStr, FUTURE_DAYS_WINDOW),
    timeZone: tz || 'UTC',
  });

  const feedId = `ics-${crypto.randomBytes(6).toString('hex')}`;
  const defaultHostLabel = fetched.host.includes('icloud.com') ? 'Apple Calendar' : fetched.host;
  const newFeed: IcsFeedSecret = {
    id: feedId,
    name: customName || preview.calendarName || defaultHostLabel,
    url: fetched.normalizedUrl,
    host: fetched.host,
    enabled: true,
    createdAt: nowIso,
    lastSyncedAt: null,
    lastError: null,
  };

  await secretRef.set(
    {
      icsFeeds: [...existingFeeds, newFeed],
      updatedAt: nowIso,
    },
    { merge: true }
  );

  const syncRes = await syncUserIcsFeeds(uid, tz);
  return {
    ok: true,
    feed: syncRes.feeds.find((f) => f.id === feedId) || toPublicIcsFeed(newFeed),
    ...syncRes,
  };
});

/**
 * Callable: Remove an external `.ics` calendar feed and delete its imported events.
 */
export const removeIcsCalendarFeed = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in first.');
  }
  const uid = request.auth.uid;
  const feedId = typeof request.data?.feedId === 'string' ? request.data.feedId.trim() : '';
  if (!feedId) {
    throw new HttpsError('invalid-argument', 'Missing feedId.');
  }

  const db = admin.firestore();
  const secretRef = db.collection('calendarSecrets').doc(uid);
  const secretSnap = await secretRef.get();
  const secretData = secretSnap.exists ? secretSnap.data() || {} : {};
  const existingFeeds = readStoredIcsFeeds(secretData);
  const remainingFeeds = existingFeeds.filter((f) => f.id !== feedId);
  const publicFeeds = remainingFeeds.map(toPublicIcsFeed);
  const nowIso = new Date().toISOString();

  const eventsSnap = await db
    .collection('calendarEvents')
    .where('uid', '==', uid)
    .get();

  const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const docSnap of eventsSnap.docs) {
    const data = docSnap.data();
    if (data.source === 'ics' && data.feedId === feedId) {
      ops.push((batch) => batch.delete(docSnap.ref));
    }
  }

  const hasGoogleTokens = Boolean(secretData.refreshToken || secretData.accessToken);
  if (remainingFeeds.length === 0 && !hasGoogleTokens) {
    if (secretSnap.exists) {
      ops.push((batch) => batch.delete(secretRef));
    }
  } else {
    ops.push((batch) =>
      batch.set(
        secretRef,
        {
          icsFeeds: remainingFeeds,
          updatedAt: nowIso,
        },
        { merge: true }
      )
    );
  }

  ops.push((batch) =>
    batch.set(
      db.collection('users').doc(uid),
      {
        icsCalendarFeeds: publicFeeds,
      },
      { merge: true }
    )
  );

  await commitInChunks(db, ops);
  return { ok: true, feeds: publicFeeds };
});

/**
 * Callable: Enable or disable an external `.ics` calendar feed and immediately re-sync.
 */
export const toggleIcsCalendarFeed = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in first.');
  }
  const uid = request.auth.uid;
  const feedId = typeof request.data?.feedId === 'string' ? request.data.feedId.trim() : '';
  const enabled = Boolean(request.data?.enabled);
  const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
  if (!feedId) {
    throw new HttpsError('invalid-argument', 'Missing feedId.');
  }

  const db = admin.firestore();
  await enforceIcsSyncRateLimit(db, uid);
  const secretRef = db.collection('calendarSecrets').doc(uid);
  const secretSnap = await secretRef.get();
  const existingFeeds = readStoredIcsFeeds(secretSnap.exists ? secretSnap.data() : undefined);
  if (!existingFeeds.some((f) => f.id === feedId)) {
    throw new HttpsError('not-found', 'Calendar feed not found.');
  }

  const updated = existingFeeds.map((f) => (f.id === feedId ? { ...f, enabled } : f));
  await secretRef.set(
    {
      icsFeeds: updated,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  const syncRes = await syncUserIcsFeeds(uid, tz);
  return { ok: true, ...syncRes };
});

/**
 * Callable: Sync all enabled `.ics` calendar feeds on demand.
 */
export const syncIcsCalendarFeeds = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign in first.');
  }
  const db = admin.firestore();
  await enforceIcsSyncRateLimit(db, request.auth.uid);
  const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
  try {
    const syncRes = await syncUserIcsFeeds(request.auth.uid, tz);
    return { ok: true, ...syncRes };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    throw new HttpsError('internal', err instanceof Error ? err.message : 'Calendar feed sync failed.');
  }
});
