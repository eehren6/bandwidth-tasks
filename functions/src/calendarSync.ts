import * as crypto from 'crypto';
import * as admin from 'firebase-admin';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import {
  FUTURE_DAYS_WINDOW,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  MAX_BATCH_OPS,
  OAUTH_SCOPES,
  PAST_DAYS_WINDOW,
  TASK_PAST_DAYS_WINDOW,
  type AvailableCalendarInfo,
  type CalendarSecretDoc,
  type GoogleCalendarApiEvent,
  type TaskDoc,
} from './calendarTypes';
import {
  buildGoogleEventBodyFromTask,
  buildPullPatchFromGoogleEvent,
  eventDiffersFromTask,
  formatTaskEventTitle,
  getLocalDateTimeParts,
  getUserTaskCalendarId,
  getUserTimeZone,
  isActionableTask,
  isAutoPushTasksEnabled,
  isGoogleCalendarEventDoc,
  resolveSelectedCalendars,
  sanitizeDocId,
  shiftDateYmd,
  shouldPullFromGoogleEvent,
  stripCompletedPrefix,
  taskSyncFieldsUnchanged,
} from './calendarMapping';
import {
  buildDeterministicGoogleEventId,
  buildOAuthResultCsp,
  calendarApiFetch,
  fetchUserCalendarList,
  getRedirectUri,
  getValidAccessTokenForUser,
  hashesEqual,
  OAUTH_BIND_COOKIE_NAME,
  parseCookieValue,
  renderOAuthResultHtml,
  sha256Hex,
  signState,
  verifyState,
} from './calendarOAuth';
import { syncUserIcsFeeds } from './icsSync';
import {
  completeGoogleDriveOAuthCallback,
  markDriveSnapshotDirtyForUids,
} from './driveSync';
import { shouldRevokeGoogleOAuthToken } from './driveSnapshot';

export type { AvailableCalendarInfo };
export { stripCompletedPrefix, formatTaskEventTitle };

const GOOGLE_OAUTH_CLIENT_ID = defineSecret('GOOGLE_OAUTH_CLIENT_ID');
const GOOGLE_OAUTH_CLIENT_SECRET = defineSecret('GOOGLE_OAUTH_CLIENT_SECRET');

async function commitInChunks(
  db: FirebaseFirestore.Firestore,
  ops: Array<(batch: FirebaseFirestore.WriteBatch) => void>
): Promise<void> {
  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + MAX_BATCH_OPS)) {
      op(batch);
    }
    await batch.commit();
  }
}

/**
 * Idempotently creates a Google Calendar event using a deterministic base32hex ID.
 * On HTTP 409 (concurrent creation or previously deleted event with the same ID),
 * revives/updates the event via PATCH with `status: 'confirmed'`.
 */
async function createOrReviveGoogleEvent(
  accessToken: string,
  taskCalId: string,
  taskId: string,
  body: Record<string, unknown>
): Promise<string | null> {
  const deterministicId = buildDeterministicGoogleEventId(taskId);
  try {
    const created = await calendarApiFetch<GoogleCalendarApiEvent>(
      accessToken,
      `/calendars/${encodeURIComponent(taskCalId)}/events`,
      {
        method: 'POST',
        body: JSON.stringify({ ...body, id: deterministicId }),
      }
    );
    return created.id || deterministicId;
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 409) {
      const revived = await calendarApiFetch<GoogleCalendarApiEvent>(
        accessToken,
        `/calendars/${encodeURIComponent(taskCalId)}/events/${encodeURIComponent(deterministicId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ ...body, status: 'confirmed' }),
        }
      );
      return revived.id || deterministicId;
    }
    throw err;
  }
}

export async function syncUserGoogleCalendar(
  uid: string,
  clientId: string,
  clientSecret: string,
  overrideTimezone?: string,
  overrides?: {
    selectedCalendarIds?: string[];
    taskCalendarId?: string;
  }
): Promise<{
  externalCount: number;
  pushedCount: number;
  pulledCount: number;
  lastSyncedAt: string;
  availableCalendars: AvailableCalendarInfo[];
}> {
  const db = admin.firestore();
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (!userSnap.exists) {
    throw new Error('User profile not found');
  }
  const user = userSnap.data() || {};
  const rawHouseholdId = typeof user.householdId === 'string' ? user.householdId.trim() : '';
  const hhSnap = rawHouseholdId ? await db.collection('households').doc(rawHouseholdId).get() : null;
  const hhMembers: string[] = Array.isArray(hhSnap?.data()?.memberUids)
    ? (hhSnap!.data()!.memberUids as string[])
    : [];
  if (!rawHouseholdId || !hhMembers.includes(uid)) {
    throw new Error('User is not an active member of their configured workspace');
  }
  const householdId = rawHouseholdId;
  const timeZone = overrideTimezone?.trim() || getUserTimeZone(user);
  const defaultComplexity = user.bandwidth?.defaultCalendarComplexity || 'medium';

  const accessToken = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
  if (!accessToken) {
    throw new Error('CALENDAR_NOT_CONNECTED');
  }

  const availableCalendars = await fetchUserCalendarList(accessToken);
  const availableMap = new Map(availableCalendars.map((c) => [c.id, c]));
  const { selectedIds, taskCalendarId } = resolveSelectedCalendars(
    availableCalendars,
    overrides?.selectedCalendarIds,
    user.selectedCalendarIds,
    overrides?.taskCalendarId,
    user
  );

  const now = new Date();
  const nowIso = now.toISOString();
  const { dateStr: todayStr } = getLocalDateTimeParts(now, timeZone);
  const startDateStr = shiftDateYmd(todayStr, -PAST_DAYS_WINDOW);
  const endDateStr = shiftDateYmd(todayStr, FUTURE_DAYS_WINDOW);
  const taskStartDateStr = shiftDateYmd(todayStr, -TASK_PAST_DAYS_WINDOW);

  const timeMin = new Date(now.getTime() - (PAST_DAYS_WINDOW + 1) * 86_400_000).toISOString();
  const timeMax = new Date(now.getTime() + (FUTURE_DAYS_WINDOW + 1) * 86_400_000).toISOString();

  // Load existing calendarEvents for this user to preserve complexity & excludeFromBandwidth overrides
  const existingEventsSnap = await db
    .collection('calendarEvents')
    .where('uid', '==', uid)
    .get();
  const existingById = new Map<string, FirebaseFirestore.DocumentData>();
  existingEventsSnap.docs.forEach((d) => existingById.set(d.id, d.data()));

  // Fetch events from all selected calendars + always include taskCalendarId for task 2-way sync
  const calendarsToFetch = Array.from(new Set([taskCalendarId, ...selectedIds]));
  const selectedSet = new Set(selectedIds);
  const nextExternalEvents = new Map<string, Record<string, unknown>>();
  const managedByTaskId = new Map<string, GoogleCalendarApiEvent>();

  for (const calId of calendarsToFetch) {
    const query = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      showDeleted: calId === taskCalendarId ? 'true' : 'false',
    });

    let items: GoogleCalendarApiEvent[] = [];
    try {
      let pageToken: string | undefined;
      for (let page = 0; page < 20; page++) {
        const pageQuery = new URLSearchParams(query);
        if (pageToken) pageQuery.set('pageToken', pageToken);
        const resp = await calendarApiFetch<{
          items?: GoogleCalendarApiEvent[];
          nextPageToken?: string;
        }>(
          accessToken,
          `/calendars/${encodeURIComponent(calId)}/events?${pageQuery.toString()}`
        );
        if (Array.isArray(resp.items)) {
          items.push(...resp.items);
        }
        if (!resp.nextPageToken) break;
        pageToken = resp.nextPageToken;
      }
    } catch (err) {
      console.error(`Failed fetching calendar ${calId} for user ${uid}:`, err);
      if (calId === taskCalendarId) throw err;
      continue;
    }

    const calMeta = availableMap.get(calId);
    const calName = calMeta?.summary || (calId === 'primary' ? 'Google Calendar' : calId);

    for (const ev of items) {
      if (!ev.id) continue;
      const managedTaskId = ev.extendedProperties?.private?.bandwidthTaskId;
      if (managedTaskId) {
        if (calId === taskCalendarId) {
          managedByTaskId.set(managedTaskId, ev);
        }
        continue;
      }

      if (!selectedSet.has(calId)) continue;
      if (ev.status === 'cancelled') continue;
      if (!ev.start?.dateTime || !ev.end?.dateTime) continue;

      const startDt = new Date(ev.start.dateTime);
      const endDt = new Date(ev.end.dateTime);
      if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) continue;

      const localStart = getLocalDateTimeParts(startDt, timeZone);
      const localEnd = getLocalDateTimeParts(endDt, timeZone);
      if (localStart.dateStr < startDateStr || localStart.dateStr > endDateStr) continue;

      const durationMinutes = Math.max(15, Math.round((endDt.getTime() - startDt.getTime()) / 60_000));
      const docId = sanitizeDocId(uid, calId, ev.id);
      const existing = existingById.get(docId);

      nextExternalEvents.set(docId, {
        id: docId,
        uid,
        householdId,
        date: localStart.dateStr,
        startTime: localStart.timeStr,
        endTime: localEnd.timeStr,
        durationMinutes,
        title: ev.summary?.trim() || 'Calendar Event',
        complexity: existing?.complexity || defaultComplexity,
        excludeFromBandwidth: existing?.excludeFromBandwidth ?? false,
        calendarName: calName,
        calendarId: calId,
        source: 'google',
        isAppManagedTask: false,
        googleEventId: ev.id,
        htmlLink: ev.htmlLink ?? existing?.htmlLink ?? null,
      });
    }
  }

  // Diff external calendar events inside the sync window (never delete ICS feed events)
  const writeOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  let externalEventsChanged = false;
  for (const [docId, oldEv] of existingById.entries()) {
    if (oldEv.isAppManagedTask || oldEv.source === 'ics') continue;
    const oldDate = String(oldEv.date || '');
    if (oldDate >= startDateStr && oldDate <= endDateStr && !nextExternalEvents.has(docId)) {
      writeOps.push((batch) => batch.delete(db.collection('calendarEvents').doc(docId)));
      externalEventsChanged = true;
    }
  }
  for (const [docId, evData] of nextExternalEvents.entries()) {
    const prevEv = existingById.get(docId);
    if (
      !prevEv ||
      prevEv.date !== evData.date ||
      prevEv.startTime !== evData.startTime ||
      prevEv.endTime !== evData.endTime ||
      prevEv.durationMinutes !== evData.durationMinutes ||
      prevEv.title !== evData.title ||
      prevEv.calendarName !== evData.calendarName ||
      prevEv.excludeFromBandwidth !== evData.excludeFromBandwidth
    ) {
      externalEventsChanged = true;
    }
    writeOps.push((batch) => batch.set(db.collection('calendarEvents').doc(docId), evData));
  }

  // 2-way task sync for this user's scheduled tasks inside their active workspace
  const tasksSnap = await db
    .collection('tasks')
    .where('householdId', '==', householdId)
    .where('assigneeId', '==', uid)
    .get();
  let pushedCount = 0;
  let pulledCount = 0;

  for (const docSnap of tasksSnap.docs) {
    const task = { id: docSnap.id, ...(docSnap.data() as Omit<TaskDoc, 'id'>) };
    if (!isActionableTask(task)) continue;

    const remoteEv = managedByTaskId.get(task.id);
    const inTaskWindow =
      Boolean(task.scheduledDate) &&
      task.scheduledDate! >= taskStartDateStr &&
      task.scheduledDate! <= endDateStr;

    if (remoteEv) {
      if (remoteEv.status === 'cancelled') {
        if (task.googleCalendarEventId) {
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: null,
              googleCalendarSyncedAt: nowIso,
              updatedByUid: 'system',
              updatedAt: nowIso,
            })
          );
          pulledCount++;
        }
        continue;
      }

      if (!task.scheduledDate) {
        // Task was unscheduled locally -> remove calendar event
        await calendarApiFetch(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalendarId)}/events/${encodeURIComponent(remoteEv.id)}`,
          { method: 'DELETE' }
        ).catch(() => undefined);
        if (task.googleCalendarEventId) {
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: null,
              googleCalendarSyncedAt: nowIso,
            })
          );
        }
        pushedCount++;
        continue;
      }

      if (eventDiffersFromTask(task, remoteEv, timeZone)) {
        if (shouldPullFromGoogleEvent(task, remoteEv)) {
          // Google Calendar was edited more recently -> pull into Bandwidth
          const pullPatch = buildPullPatchFromGoogleEvent(task, remoteEv, timeZone, nowIso);
          if (pullPatch) {
            writeOps.push((batch) => batch.update(docSnap.ref, pullPatch));
            pulledCount++;
          }
        } else {
          // Bandwidth was edited more recently -> push to Google Calendar
          const body = buildGoogleEventBodyFromTask(task, timeZone);
          await calendarApiFetch<GoogleCalendarApiEvent>(
            accessToken,
            `/calendars/${encodeURIComponent(taskCalendarId)}/events/${encodeURIComponent(remoteEv.id)}`,
            {
              method: 'PATCH',
              body: JSON.stringify(body),
            }
          );
          writeOps.push((batch) =>
            batch.update(docSnap.ref, {
              googleCalendarEventId: remoteEv.id,
              googleCalendarSyncedAt: nowIso,
            })
          );
          pushedCount++;
        }
      } else if (task.googleCalendarEventId !== remoteEv.id) {
        writeOps.push((batch) =>
          batch.update(docSnap.ref, {
            googleCalendarEventId: remoteEv.id,
            googleCalendarSyncedAt: nowIso,
          })
        );
      }
      continue;
    }

    // No remote event found in window: push open scheduled tasks only when auto-push mode is active
    if (
      isAutoPushTasksEnabled(user) &&
      task.status === 'todo' &&
      inTaskWindow &&
      !task.googleCalendarEventId
    ) {
      const body = buildGoogleEventBodyFromTask(task, timeZone);
      const createdId = await createOrReviveGoogleEvent(accessToken, taskCalendarId, task.id, body);
      if (createdId) {
        writeOps.push((batch) =>
          batch.update(docSnap.ref, {
            googleCalendarEventId: createdId,
            googleCalendarSyncedAt: nowIso,
          })
        );
        pushedCount++;
      }
    }
  }

  writeOps.push((batch) =>
    batch.set(
      userRef,
      {
        availableCalendars,
        selectedCalendarIds: selectedIds,
        taskCalendarId,
        lastCalendarSyncAt: nowIso,
        calendarBackendConnected: true,
        ...(overrideTimezone?.trim() ? { timezone: overrideTimezone.trim() } : {}),
      },
      { merge: true }
    )
  );

  await commitInChunks(db, writeOps);

  if (externalEventsChanged) {
    await markDriveSnapshotDirtyForUids(db, [uid]).catch(() => undefined);
  }

  return {
    externalCount: nextExternalEvents.size,
    pushedCount,
    pulledCount,
    lastSyncedAt: nowIso,
    availableCalendars,
  };
}

/**
 * 1. Start server-side Google Calendar OAuth (returns consent URL with signed state)
 */
export const startGoogleCalendarOAuth = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to connect Google Calendar.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError(
        'failed-precondition',
        'Google Calendar OAuth secrets are not configured on the server yet.'
      );
    }

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : '';
    const rawBindHash =
      typeof request.data?.bindHash === 'string' ? request.data.bindHash.trim().toLowerCase() : '';
    const bindHash = /^[a-f0-9]{64}$/.test(rawBindHash) ? rawBindHash : '';
    const nonce = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + 10 * 60 * 1000;

    await admin
      .firestore()
      .collection('oauthStates')
      .doc(nonce)
      .set({
        uid: request.auth.uid,
        tz,
        ...(bindHash ? { bindHash } : {}),
        createdAt: new Date().toISOString(),
        expiresAt,
      });

    const state = signState(
      {
        uid: request.auth.uid,
        tz,
        nonce,
        exp: expiresAt,
      },
      clientSecret
    );

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri(),
      response_type: 'code',
      scope: OAUTH_SCOPES.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });

    return {
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    };
  }
);

/**
 * 2. Google Calendar OAuth Callback (exchanges code for refresh token + runs initial sync)
 */
export const googleCalendarOAuthCallback = onRequest(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET], cors: false },
  async (req, res) => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    const cspNonce = crypto.randomBytes(16).toString('base64');

    const sendOAuthHtml = (
      status: number,
      title: string,
      message: string,
      success: boolean,
      postMessageType = 'BANDWIDTH_GCAL_OAUTH_DONE'
    ) => {
      res.setHeader('Content-Security-Policy', buildOAuthResultCsp(cspNonce));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader(
        'Set-Cookie',
        `${OAUTH_BIND_COOKIE_NAME}=; Path=/api/gcal-oauth-callback; Max-Age=0; SameSite=Lax; Secure`
      );
      res.status(status).type('text/html; charset=utf-8').send(
        renderOAuthResultHtml(title, message, success, cspNonce, postMessageType)
      );
    };

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const stateRaw = typeof req.query.state === 'string' ? req.query.state : '';
    if (errorParam) {
      const peekState = stateRaw ? verifyState(stateRaw, clientSecret) : null;
      const isDriveFlow = peekState?.flow === 'drive';
      const serviceName = isDriveFlow ? 'Google Drive' : 'Google Calendar';
      const postMsgType = isDriveFlow
        ? 'BANDWIDTH_GDRIVE_OAUTH_DONE'
        : 'BANDWIDTH_GCAL_OAUTH_DONE';
      const safeReason =
        errorParam === 'access_denied'
          ? `You declined the ${serviceName} permission request. You can reconnect anytime in Settings.`
          : `${serviceName} authorization could not be completed. Please try connecting again.`;
      sendOAuthHtml(400, 'Connection Cancelled', safeReason, false, postMsgType);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code || !stateRaw) {
      sendOAuthHtml(400, 'Invalid Request', 'Missing authorization code or state.', false);
      return;
    }

    const state = verifyState(stateRaw, clientSecret);
    const stateNonce = typeof state?.nonce === 'string' ? state.nonce : '';
    if (!state || typeof state.uid !== 'string' || stateNonce.length < 16) {
      sendOAuthHtml(
        400,
        'Session Expired',
        'Your authorization link expired. Please tap Connect Google Calendar again in Bandwidth.',
        false
      );
      return;
    }

    const uid = state.uid;
    const tz = typeof state.tz === 'string' ? state.tz : '';
    const signedFlow = state.flow === 'drive' ? 'drive' : 'calendar';
    const db = admin.firestore();

    // Consume single-use OAuth state nonce atomically and verify browser-session cookie when bound.
    // Firebase Hosting forwards only `__session` through Hosting rewrites to Cloud Functions.
    const cookieToken =
      parseCookieValue(req.headers.cookie, OAUTH_BIND_COOKIE_NAME) ||
      parseCookieValue(req.headers.cookie, 'bw_gcal_oauth');
    const stateCheck = await db.runTransaction(async (tx) => {
      const stateRef = db.collection('oauthStates').doc(stateNonce);
      const snap = await tx.get(stateRef);
      if (!snap.exists) {
        return { ok: false as const, reason: 'expired' as const };
      }
      const data = snap.data() as {
        uid?: string;
        flow?: string;
        includeNotes?: boolean;
        includePrivate?: boolean;
        autoSyncEnabled?: boolean;
        expiresAt?: number;
        bindHash?: string;
      };
      tx.delete(stateRef);
      const storedFlow = data.flow === 'drive' ? 'drive' : 'calendar';
      if (
        data.uid !== uid ||
        storedFlow !== signedFlow ||
        typeof data.expiresAt !== 'number' ||
        Date.now() > data.expiresAt
      ) {
        return { ok: false as const, reason: 'expired' as const };
      }
      const flowMeta = {
        flow: storedFlow as 'calendar' | 'drive',
        includeNotes: data.includeNotes !== false,
        includePrivate: Boolean(data.includePrivate),
        autoSyncEnabled: data.autoSyncEnabled !== false,
      };
      if (data.bindHash) {
        if (!cookieToken || !hashesEqual(sha256Hex(cookieToken), data.bindHash)) {
          return { ok: false as const, reason: 'session_mismatch' as const };
        }
        return { ok: true as const, requireEmailMatch: false, ...flowMeta };
      }
      // Without browser cookie binding (e.g. Android external browser), require Google account email match (H4)
      return { ok: true as const, requireEmailMatch: true, ...flowMeta };
    });

    if (!stateCheck.ok) {
      const postMsgType =
        signedFlow === 'drive' ? 'BANDWIDTH_GDRIVE_OAUTH_DONE' : 'BANDWIDTH_GCAL_OAUTH_DONE';
      if (stateCheck.reason === 'session_mismatch') {
        sendOAuthHtml(
          403,
          'Browser Session Mismatch',
          'Please start the Google connection again from Bandwidth in this browser.',
          false,
          postMsgType
        );
      } else {
        sendOAuthHtml(
          400,
          'Session Expired',
          'Your authorization link expired or was already used. Please tap Connect again in Bandwidth.',
          false,
          postMsgType
        );
      }
      return;
    }

    if (stateCheck.flow === 'drive') {
      await completeGoogleDriveOAuthCallback({
        uid,
        code,
        tz,
        requireEmailMatch: stateCheck.requireEmailMatch,
        includeNotes: stateCheck.includeNotes,
        includePrivate: stateCheck.includePrivate,
        autoSyncEnabled: stateCheck.autoSyncEnabled,
        clientId,
        clientSecret,
        sendOAuthHtml: (status, title, message, success) =>
          sendOAuthHtml(status, title, message, success, 'BANDWIDTH_GDRIVE_OAUTH_DONE'),
      });
      return;
    }

    try {
      const tokenBody = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: getRedirectUri(),
        grant_type: 'authorization_code',
      });

      const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      if (!tokenResp.ok) {
        const errText = await tokenResp.text().catch(() => '');
        console.error('OAuth code exchange failed:', tokenResp.status, errText);
        sendOAuthHtml(
          400,
          'Connection Failed',
          'Could not exchange Google authorization code. Please try connecting again.',
          false
        );
        return;
      }

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };

      const secretRef = db.collection('calendarSecrets').doc(uid);
      const existingSecret = await secretRef.get();
      const refreshToken =
        tokenData.refresh_token || (existingSecret.data()?.refreshToken as string | undefined) || '';

      if (!tokenData.access_token || !refreshToken) {
        sendOAuthHtml(
          400,
          'Missing Refresh Token',
          'Google did not return offline access. Please remove Bandwidth from your Google Account permissions and reconnect.',
          false
        );
        return;
      }

      // H4: When cookie binding was not used (e.g. Android system browser), verify the authorizing
      // Google account's verified email matches the signed-in Firebase user's email.
      if (stateCheck.requireEmailMatch) {
        const [authUser, userInfoResp] = await Promise.all([
          admin.auth().getUser(uid),
          fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
          }),
        ]);
        const userInfo = userInfoResp.ok
          ? ((await userInfoResp.json()) as { email?: string; verified_email?: boolean })
          : null;
        const expectedEmail = (authUser.email || '').trim().toLowerCase();
        const actualEmail = (userInfo?.email || '').trim().toLowerCase();
        if (
          !expectedEmail ||
          !authUser.emailVerified ||
          !actualEmail ||
          userInfo?.verified_email !== true ||
          actualEmail !== expectedEmail
        ) {
          await fetch(
            `${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenData.refresh_token || tokenData.access_token)}`,
            { method: 'POST' }
          ).catch(() => undefined);
          sendOAuthHtml(
            403,
            'Account Mismatch',
            'Please authorize the same Google account you are signed into Bandwidth with.',
            false
          );
          return;
        }
      }

      const nowIso = new Date().toISOString();
      await secretRef.set({
        uid,
        accessToken: tokenData.access_token,
        refreshToken,
        expiresAt: Date.now() + (tokenData.expires_in || 3500) * 1000,
        updatedAt: nowIso,
      });

      await db.collection('users').doc(uid).set(
        {
          calendarSyncEnabled: true,
          calendarBackendConnected: true,
          ...(tz ? { timezone: tz } : {}),
        },
        { merge: true }
      );

      // Run initial 2-way sync right away
      await syncUserGoogleCalendar(uid, clientId, clientSecret, tz || undefined);

      sendOAuthHtml(
        200,
        'Google Calendar Connected!',
        'Your 2-way sync is active and will stay synced automatically in the background. You can return to Bandwidth now.',
        true
      );
    } catch (err) {
      console.error('OAuth callback error:', err);
      sendOAuthHtml(
        500,
        'Sync Error',
        'Connected, but an error occurred during the initial sync. Return to Bandwidth and tap Sync Now.',
        false
      );
    }
  }
);

/**
 * 3. On-Demand 2-Way Calendar Sync (Callable from Web & Android, zero popups!)
 */
export const syncGoogleCalendar = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to sync Google Calendar.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError('failed-precondition', 'Google Calendar OAuth secrets are not configured.');
    }

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
    const selectedCalendarIds = Array.isArray(request.data?.selectedCalendarIds)
      ? (request.data.selectedCalendarIds as unknown[]).map(String).filter(Boolean)
      : undefined;
    const taskCalendarId =
      typeof request.data?.taskCalendarId === 'string' ? request.data.taskCalendarId.trim() : undefined;
    try {
      const result = await syncUserGoogleCalendar(request.auth.uid, clientId, clientSecret, tz, {
        selectedCalendarIds,
        taskCalendarId,
      });
      return { ok: true, ...result };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Calendar sync failed';
      if (msg === 'CALENDAR_NOT_CONNECTED' || msg === 'GOOGLE_TOKEN_REVOKED') {
        throw new HttpsError('failed-precondition', 'CALENDAR_NOT_CONNECTED');
      }
      throw new HttpsError('internal', msg);
    }
  }
);

/**
 * 4. Disconnect Google Calendar (Revokes token + deletes server-only calendarSecrets/{uid})
 */
export const disconnectGoogleCalendarServer = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in first.');
    }
    const uid = request.auth.uid;
    const db = admin.firestore();
    const secretRef = db.collection('calendarSecrets').doc(uid);
    const [snap, driveSnap] = await Promise.all([
      secretRef.get(),
      db.collection('driveSecrets').doc(uid).get(),
    ]);
    if (snap.exists) {
      const data = snap.data() as CalendarSecretDoc;
      const hasDriveTokens = Boolean(
        driveSnap.exists && (driveSnap.data()?.refreshToken || driveSnap.data()?.accessToken)
      );
      const tokenToRevoke = data.refreshToken || data.accessToken;
      if (tokenToRevoke && shouldRevokeGoogleOAuthToken(hasDriveTokens)) {
        await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenToRevoke)}`, {
          method: 'POST',
        }).catch(() => undefined);
      }
      const rawData = snap.data() as Record<string, unknown>;
      const hasIcsFeeds = Array.isArray(rawData.icsFeeds) && rawData.icsFeeds.length > 0;
      if (hasIcsFeeds) {
        await secretRef.update({
          refreshToken: admin.firestore.FieldValue.delete(),
          accessToken: admin.firestore.FieldValue.delete(),
          expiresAt: admin.firestore.FieldValue.delete(),
          updatedAt: new Date().toISOString(),
        });
      } else {
        await secretRef.delete();
      }
    }

    // Remove synced Google Calendar events for this user (preserving any subscribed ICS feeds)
    const eventsSnap = await db.collection('calendarEvents').where('uid', '==', uid).get();
    const deleteOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
    for (const evDoc of eventsSnap.docs) {
      if (isGoogleCalendarEventDoc(evDoc.data())) {
        deleteOps.push((batch) => batch.delete(evDoc.ref));
      }
    }
    if (deleteOps.length > 0) {
      await commitInChunks(db, deleteOps);
    }

    await db.collection('users').doc(uid).set(
      {
        calendarSyncEnabled: false,
        calendarBackendConnected: false,
      },
      { merge: true }
    );

    return { ok: true, removedEvents: deleteOps.length };
  }
);

/**
 * 5. Background 2-Way Calendar Sync (Every 15 minutes for all connected users)
 */
export const scheduledGoogleCalendarSync = onSchedule(
  {
    schedule: 'every 15 minutes',
    timeoutSeconds: 300,
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async () => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const db = admin.firestore();
    const secretsSnap = await db.collection('calendarSecrets').get();
    const icsUids: string[] = [];

    for (const secretDoc of secretsSnap.docs) {
      const uid = secretDoc.id;
      const secretData = secretDoc.data() || {};
      const hasGoogleTokens = Boolean(secretData.refreshToken || secretData.accessToken);
      const hasIcsFeeds =
        Array.isArray(secretData.icsFeeds) &&
        secretData.icsFeeds.some(
          (f: unknown) => Boolean(f && typeof f === 'object' && (f as { enabled?: boolean }).enabled !== false)
        );

      if (hasGoogleTokens) {
        try {
          const userSnap = await db.collection('users').doc(uid).get();
          if (userSnap.exists && userSnap.data()?.calendarSyncEnabled) {
            await syncUserGoogleCalendar(uid, clientId, clientSecret);
          }
        } catch (err) {
          console.error(`Scheduled Google calendar sync failed for user ${uid}:`, err);
        }
      }

      if (hasIcsFeeds) {
        icsUids.push(uid);
      }
    }

    // H3: Fan out per-user ICS sync in bounded concurrent batches with cooperative
    // AbortController cancellation so timed-out syncs actually stop fetching and never
    // commit partial chunks after the deadline.
    const ICS_BATCH_CONCURRENCY = 5;
    const PER_USER_ICS_DEADLINE_MS = 55_000; // 5 feeds x 10s fetch timeout + 5s buffer
    for (let i = 0; i < icsUids.length; i += ICS_BATCH_CONCURRENCY) {
      const batchUids = icsUids.slice(i, i + ICS_BATCH_CONCURRENCY);
      await Promise.allSettled(
        batchUids.map(async (uid) => {
          const controller = new AbortController();
          const deadlineTimer = setTimeout(() => controller.abort(), PER_USER_ICS_DEADLINE_MS);
          try {
            await syncUserIcsFeeds(uid, undefined, { signal: controller.signal });
          } catch (err) {
            console.error(`Scheduled ICS feed sync failed for user ${uid}:`, err);
          } finally {
            clearTimeout(deadlineTimer);
          }
        })
      );
    }
  }
);

/**
 * 6. Real-Time Task -> Google Calendar Push (Firestore Trigger)
 * Immediately creates, updates (including ✓ prefix on completion), or deletes
 * Google Calendar events when a task is created, edited, completed, reopened,
 * unscheduled, reassigned, or deleted.
 */
export const onTaskWrittenCalendarSync = onDocumentWritten(
  {
    document: 'tasks/{taskId}',
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async (event) => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const beforeSnap = event.data?.before;
    const afterSnap = event.data?.after;
    const before = beforeSnap?.exists ? ({ id: beforeSnap.id, ...(beforeSnap.data() as Omit<TaskDoc, 'id'>) }) : null;
    const after = afterSnap?.exists ? ({ id: afterSnap.id, ...(afterSnap.data() as Omit<TaskDoc, 'id'>) }) : null;

    // Loop prevention: if only calendar metadata / updatedAt changed, skip
    if (before && after && taskSyncFieldsUnchanged(before, after)) {
      return;
    }

    const db = admin.firestore();

    // Verify a UID belongs to the task's household before touching their Google Calendar
    const isHouseholdMember = async (householdId: string | undefined, uid: string | undefined) => {
      if (!householdId || !uid) return false;
      const hhSnap = await db.collection('households').doc(householdId).get();
      if (!hhSnap.exists) return false;
      const memberUids = hhSnap.data()?.memberUids;
      return Array.isArray(memberUids) && memberUids.includes(uid);
    };

    // Confirm a Google Calendar event actually belongs to this Bandwidth task before PATCH or DELETE
    const verifyEventOwnership = async (
      token: string,
      calId: string,
      googleEventId: string,
      expectedTaskId: string
    ): Promise<'owned' | 'missing' | 'mismatch'> => {
      try {
        const existing = await calendarApiFetch<GoogleCalendarApiEvent>(
          token,
          `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(googleEventId)}`
        );
        if (existing.status === 'cancelled') return 'missing';
        const linkedTaskId = existing.extendedProperties?.private?.bandwidthTaskId;
        return linkedTaskId === expectedTaskId ? 'owned' : 'mismatch';
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 410) return 'missing';
        throw err;
      }
    };

    // Helper to delete a Google Calendar event on a specific user's configured task calendar
    const deleteEventForUser = async (
      uid: string,
      googleEventId: string,
      expectedTaskId: string,
      householdId: string | undefined
    ) => {
      try {
        if (!(await isHouseholdMember(householdId, uid))) {
          console.warn(`Refusing to delete calendar event for non-member ${uid} on task ${expectedTaskId}`);
          return;
        }
        const token = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
        if (!token) return;
        const uSnap = await db.collection('users').doc(uid).get();
        const calId = getUserTaskCalendarId(uSnap.data() || {});
        const ownership = await verifyEventOwnership(token, calId, googleEventId, expectedTaskId);
        if (ownership !== 'owned') {
          if (ownership === 'mismatch') {
            console.warn(
              `Refusing to delete Google event ${googleEventId}: bandwidthTaskId does not match ${expectedTaskId}`
            );
          }
          return;
        }
        await calendarApiFetch(
          token,
          `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(googleEventId)}`,
          { method: 'DELETE' }
        );
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 404 && status !== 410) {
          console.error(`Failed deleting calendar event ${googleEventId} for user ${uid}:`, err);
        }
      }
    };

    // Case 1: Task deleted -> delete its calendar event
    if (before && !after) {
      if (before.googleCalendarEventId && before.assigneeId) {
        await deleteEventForUser(before.assigneeId, before.googleCalendarEventId, before.id, before.householdId);
      }
      return;
    }

    if (!after) return;

    // Case 2: Task was reassigned to a different user -> delete event from old assignee's calendar
    let currentEventId = after.googleCalendarEventId || null;
    if (before && before.assigneeId !== after.assigneeId && before.googleCalendarEventId) {
      await deleteEventForUser(before.assigneeId, before.googleCalendarEventId, before.id, before.householdId);
      currentEventId = null;
    }

    // Verify assignee belongs to the task's household before pushing or modifying their calendar
    if (!after.assigneeId || !(await isHouseholdMember(after.householdId, after.assigneeId))) {
      return;
    }

    // Check if current assignee has server-side calendar sync enabled
    const userSnap = await db.collection('users').doc(after.assigneeId).get();
    if (!userSnap.exists) return;
    const user = userSnap.data() || {};
    if (!user.calendarSyncEnabled) return;

    const accessToken = await getValidAccessTokenForUser(db, after.assigneeId, clientId, clientSecret);
    if (!accessToken) return;

    const timeZone = getUserTimeZone(user);
    const taskCalId = getUserTaskCalendarId(user);
    const nowIso = new Date().toISOString();
    const shouldHaveEvent = Boolean(after.scheduledDate) && isActionableTask(after);

    // Case 3: Unscheduled or pending/declined -> delete existing event and clear link
    if (!shouldHaveEvent) {
      if (currentEventId) {
        await deleteEventForUser(after.assigneeId, currentEventId, after.id, after.householdId);
        await afterSnap!.ref.update({
          googleCalendarEventId: null,
          googleCalendarSyncedAt: nowIso,
        });
      }
      return;
    }

    const body = buildGoogleEventBodyFromTask(after, timeZone);

    // Case 4: Existing linked event -> verify ownership, then PATCH
    if (currentEventId) {
      try {
        const ownership = await verifyEventOwnership(accessToken, taskCalId, currentEventId, after.id);
        if (ownership === 'mismatch') {
          console.warn(
            `Refusing to patch Google event ${currentEventId}: bandwidthTaskId does not match ${after.id}`
          );
          await afterSnap!.ref.update({
            googleCalendarEventId: null,
            googleCalendarSyncedAt: nowIso,
          });
          return;
        }
        if (ownership === 'owned') {
          await calendarApiFetch<GoogleCalendarApiEvent>(
            accessToken,
            `/calendars/${encodeURIComponent(taskCalId)}/events/${encodeURIComponent(currentEventId)}`,
            {
              method: 'PATCH',
              body: JSON.stringify(body),
            }
          );
          await afterSnap!.ref.update({
            googleCalendarSyncedAt: nowIso,
          });
          return;
        }
        // ownership === 'missing': event was deleted externally; fall through to recreate if still open
        currentEventId = null;
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 404 && status !== 410) {
          console.error(`Failed patching calendar event ${currentEventId}:`, err);
          return;
        }
        currentEventId = null;
      }
    }

    // Case 5: No event yet -> create or revive with a deterministic base32hex ID (prevents race duplicates)
    if (after.status === 'todo' && isAutoPushTasksEnabled(user)) {
      try {
        const createdId = await createOrReviveGoogleEvent(accessToken, taskCalId, after.id, body);
        if (createdId) {
          await afterSnap!.ref.update({
            googleCalendarEventId: createdId,
            googleCalendarSyncedAt: nowIso,
          });
        }
      } catch (err) {
        console.error(`Failed creating calendar event for task ${after.id}:`, err);
      }
    }
  }
);

/**
 * 7. Manual Push Single Task -> Google Calendar (Callable for "Add to Cal" button)
 */
export const pushTaskToGoogleCalendar = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first.');
    }
    const uid = request.auth.uid;
    const taskId = typeof request.data?.taskId === 'string' ? request.data.taskId.trim() : '';
    if (!taskId) {
      throw new HttpsError('invalid-argument', 'Missing taskId.');
    }

    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError('failed-precondition', 'Google Calendar OAuth secrets are not configured.');
    }

    const db = admin.firestore();
    const [userSnap, taskSnap] = await Promise.all([
      db.collection('users').doc(uid).get(),
      db.collection('tasks').doc(taskId).get(),
    ]);

    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User profile not found.');
    }
    if (!taskSnap.exists) {
      throw new HttpsError('not-found', 'Task not found.');
    }

    const user = userSnap.data() || {};
    const task = { id: taskSnap.id, ...(taskSnap.data() as Omit<TaskDoc, 'id'>) };
    if (task.assigneeId !== uid) {
      throw new HttpsError('permission-denied', 'You can only push tasks assigned to you.');
    }
    const taskHhSnap = task.householdId
      ? await db.collection('households').doc(task.householdId).get()
      : null;
    const taskHhMembers: string[] = Array.isArray(taskHhSnap?.data()?.memberUids)
      ? (taskHhSnap!.data()!.memberUids as string[])
      : [];
    if (!task.householdId || !taskHhMembers.includes(uid)) {
      throw new HttpsError('permission-denied', 'You are not a member of this task workspace.');
    }
    if (!task.scheduledDate) {
      throw new HttpsError('failed-precondition', 'Schedule a date on this task before adding it to Google Calendar.');
    }

    const accessToken = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
    if (!accessToken) {
      throw new HttpsError('failed-precondition', 'CALENDAR_NOT_CONNECTED');
    }

    const timeZone =
      (typeof request.data?.timezone === 'string' && request.data.timezone.trim()) ||
      getUserTimeZone(user);
    const taskCalId = getUserTaskCalendarId(user);
    const body = buildGoogleEventBodyFromTask(task, timeZone);
    const nowIso = new Date().toISOString();

    let eventId = task.googleCalendarEventId || null;
    if (eventId) {
      try {
        await calendarApiFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalId)}/events/${encodeURIComponent(eventId)}`,
          { method: 'PATCH', body: JSON.stringify(body) }
        );
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status === 404 || status === 410) {
          eventId = null;
        } else {
          throw new HttpsError('internal', err instanceof Error ? err.message : 'Failed updating event');
        }
      }
    }

    if (!eventId) {
      const createdId = await createOrReviveGoogleEvent(accessToken, taskCalId, task.id, body);
      if (!createdId) {
        throw new HttpsError('internal', 'Google Calendar did not return an event ID.');
      }
      eventId = createdId;
    }

    await taskSnap.ref.update({
      googleCalendarEventId: eventId,
      googleCalendarSyncedAt: nowIso,
    });

    return { ok: true, googleCalendarEventId: eventId };
  }
);
