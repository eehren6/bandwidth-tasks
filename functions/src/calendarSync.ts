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
  resolveSelectedCalendars,
  sanitizeDocId,
  shiftDateYmd,
  shouldPullFromGoogleEvent,
  stripCompletedPrefix,
  taskSyncFieldsUnchanged,
} from './calendarMapping';
import {
  calendarApiFetch,
  fetchUserCalendarList,
  getRedirectUri,
  getValidAccessTokenForUser,
  renderOAuthResultHtml,
  signState,
  verifyState,
} from './calendarOAuth';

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
  const householdId = String(user.householdId || `hh-${uid}`);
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
      const resp = await calendarApiFetch<{ items?: GoogleCalendarApiEvent[] }>(
        accessToken,
        `/calendars/${encodeURIComponent(calId)}/events?${query.toString()}`
      );
      items = Array.isArray(resp.items) ? resp.items : [];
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
        isAppManagedTask: false,
        googleEventId: ev.id,
        htmlLink: ev.htmlLink ?? existing?.htmlLink ?? null,
      });
    }
  }

  // Diff external calendar events inside the sync window
  const writeOps: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];
  for (const [docId, oldEv] of existingById.entries()) {
    if (oldEv.isAppManagedTask) continue;
    const oldDate = String(oldEv.date || '');
    if (oldDate >= startDateStr && oldDate <= endDateStr && !nextExternalEvents.has(docId)) {
      writeOps.push((batch) => batch.delete(db.collection('calendarEvents').doc(docId)));
    }
  }
  for (const [docId, evData] of nextExternalEvents.entries()) {
    writeOps.push((batch) => batch.set(db.collection('calendarEvents').doc(docId), evData));
  }

  // 2-way task sync for this user's scheduled tasks
  const tasksSnap = await db.collection('tasks').where('assigneeId', '==', uid).get();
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
      const created = await calendarApiFetch<GoogleCalendarApiEvent>(
        accessToken,
        `/calendars/${encodeURIComponent(taskCalendarId)}/events`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        }
      );
      if (created.id) {
        writeOps.push((batch) =>
          batch.update(docSnap.ref, {
            googleCalendarEventId: created.id,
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
    const state = signState(
      {
        uid: request.auth.uid,
        tz,
        exp: Date.now() + 10 * 60 * 1000,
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

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    if (errorParam) {
      res
        .status(400)
        .send(renderOAuthResultHtml('Connection Cancelled', `Google returned: ${errorParam}`, false));
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const stateRaw = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !stateRaw) {
      res
        .status(400)
        .send(renderOAuthResultHtml('Invalid Request', 'Missing authorization code or state.', false));
      return;
    }

    const state = verifyState(stateRaw, clientSecret);
    if (!state || typeof state.uid !== 'string') {
      res
        .status(400)
        .send(
          renderOAuthResultHtml(
            'Session Expired',
            'Your authorization link expired. Please tap Connect Google Calendar again in Bandwidth.',
            false
          )
        );
      return;
    }

    const uid = state.uid;
    const tz = typeof state.tz === 'string' ? state.tz : '';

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
        res
          .status(400)
          .send(
            renderOAuthResultHtml(
              'Connection Failed',
              'Could not exchange Google authorization code. Please try connecting again.',
              false
            )
          );
        return;
      }

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };

      const db = admin.firestore();
      const secretRef = db.collection('calendarSecrets').doc(uid);
      const existingSecret = await secretRef.get();
      const refreshToken =
        tokenData.refresh_token || (existingSecret.data()?.refreshToken as string | undefined) || '';

      if (!tokenData.access_token || !refreshToken) {
        res
          .status(400)
          .send(
            renderOAuthResultHtml(
              'Missing Refresh Token',
              'Google did not return offline access. Please remove Bandwidth from your Google Account permissions and reconnect.',
              false
            )
          );
        return;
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

      res
        .status(200)
        .send(
          renderOAuthResultHtml(
            'Google Calendar Connected!',
            'Your 2-way sync is active and will stay synced automatically in the background. You can return to Bandwidth now.',
            true
          )
        );
    } catch (err) {
      console.error('OAuth callback error:', err);
      res
        .status(500)
        .send(
          renderOAuthResultHtml(
            'Sync Error',
            'Connected, but an error occurred during the initial sync. Return to Bandwidth and tap Sync Now.',
            false
          )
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
    const snap = await secretRef.get();
    if (snap.exists) {
      const data = snap.data() as CalendarSecretDoc;
      const tokenToRevoke = data.refreshToken || data.accessToken;
      if (tokenToRevoke) {
        await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenToRevoke)}`, {
          method: 'POST',
        }).catch(() => undefined);
      }
      await secretRef.delete();
    }

    await db.collection('users').doc(uid).set(
      {
        calendarSyncEnabled: false,
        calendarBackendConnected: false,
      },
      { merge: true }
    );

    return { ok: true };
  }
);

/**
 * 5. Background 2-Way Calendar Sync (Every 15 minutes for all connected users)
 */
export const scheduledGoogleCalendarSync = onSchedule(
  {
    schedule: 'every 15 minutes',
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async () => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const db = admin.firestore();
    const secretsSnap = await db.collection('calendarSecrets').get();
    for (const secretDoc of secretsSnap.docs) {
      const uid = secretDoc.id;
      try {
        const userSnap = await db.collection('users').doc(uid).get();
        if (!userSnap.exists || !userSnap.data()?.calendarSyncEnabled) continue;
        await syncUserGoogleCalendar(uid, clientId, clientSecret);
      } catch (err) {
        console.error(`Scheduled calendar sync failed for user ${uid}:`, err);
      }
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

    // Helper to delete a Google Calendar event on a specific user's configured task calendar
    const deleteEventForUser = async (uid: string, googleEventId: string) => {
      try {
        const token = await getValidAccessTokenForUser(db, uid, clientId, clientSecret);
        if (!token) return;
        const uSnap = await db.collection('users').doc(uid).get();
        const calId = getUserTaskCalendarId(uSnap.data() || {});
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
        await deleteEventForUser(before.assigneeId, before.googleCalendarEventId);
      }
      return;
    }

    if (!after) return;

    // Case 2: Task was reassigned to a different user -> delete event from old assignee's calendar
    let currentEventId = after.googleCalendarEventId || null;
    if (before && before.assigneeId !== after.assigneeId && before.googleCalendarEventId) {
      await deleteEventForUser(before.assigneeId, before.googleCalendarEventId);
      currentEventId = null;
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
        await deleteEventForUser(after.assigneeId, currentEventId);
        await afterSnap!.ref.update({
          googleCalendarEventId: null,
          googleCalendarSyncedAt: nowIso,
        });
      }
      return;
    }

    const body = buildGoogleEventBodyFromTask(after, timeZone);

    // Case 4: Existing linked event -> PATCH (updates title with ✓ on done, notes, date/time/duration)
    if (currentEventId) {
      try {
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
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 404 && status !== 410) {
          console.error(`Failed patching calendar event ${currentEventId}:`, err);
          return;
        }
        // Event was deleted externally; fall through to recreate only if task is still open
        currentEventId = null;
      }
    }

    // Case 5: No event yet -> create one for open scheduled tasks only when auto-push mode is enabled
    if (after.status === 'todo' && isAutoPushTasksEnabled(user)) {
      try {
        const created = await calendarApiFetch<GoogleCalendarApiEvent>(
          accessToken,
          `/calendars/${encodeURIComponent(taskCalId)}/events`,
          {
            method: 'POST',
            body: JSON.stringify(body),
          }
        );
        if (created.id) {
          await afterSnap!.ref.update({
            googleCalendarEventId: created.id,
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
      const created = await calendarApiFetch<GoogleCalendarApiEvent>(
        accessToken,
        `/calendars/${encodeURIComponent(taskCalId)}/events`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      if (!created.id) {
        throw new HttpsError('internal', 'Google Calendar did not return an event ID.');
      }
      eventId = created.id;
    }

    await taskSnap.ref.update({
      googleCalendarEventId: eventId,
      googleCalendarSyncedAt: nowIso,
    });

    return { ok: true, googleCalendarEventId: eventId };
  }
);
