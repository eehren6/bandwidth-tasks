import * as crypto from 'crypto';
import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';

admin.initializeApp();
const db = admin.firestore();
const BRIDGE_SECRET = defineSecret('BRIDGE_SECRET');
const MAX_WORKSPACE_MEMBERS = 5;
const MAX_BATCH_OPS = 450;

function secretsEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const bufA = Buffer.from(provided, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function commitInChunks(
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
 * 1. Join Workspace via Invite Code (Callable Function, supports up to 5 members)
 * Atomically validates the invite code, checks member cap (<= 5), appends the
 * authenticated user's UID to household.memberUids, syncs /invites/{code},
 * and updates users/{uid}.householdId inside a Firestore transaction.
 */
export const joinWorkspaceByCode = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in with Google to join a workspace.');
  }

  const uid = request.auth.uid;
  const email = request.auth.token.email || '';
  const code = String(request.data?.inviteCode || '')
    .trim()
    .toUpperCase();

  if (!code) {
    throw new HttpsError('invalid-argument', 'Please provide an invite code.');
  }

  let targetHouseholdId: string | null = null;
  const inviteSnap = await db.collection('invites').doc(code).get();
  if (inviteSnap.exists) {
    targetHouseholdId = inviteSnap.data()?.householdId || null;
  }

  if (!targetHouseholdId) {
    const hhQuery = await db
      .collection('households')
      .where('inviteCode', '==', code)
      .limit(1)
      .get();
    if (!hhQuery.empty) {
      targetHouseholdId = hhQuery.docs[0].id;
    }
  }

  if (!targetHouseholdId) {
    throw new HttpsError('not-found', `No workspace found with invite code "${code}".`);
  }

  const hhRef = db.collection('households').doc(targetHouseholdId);
  const inviteRef = db.collection('invites').doc(code);
  const userRef = db.collection('users').doc(uid);

  const result = await db.runTransaction(async (tx) => {
    const hhSnap = await tx.get(hhRef);
    if (!hhSnap.exists) {
      throw new HttpsError('not-found', `No workspace found with invite code "${code}".`);
    }

    const hhData = hhSnap.data() || {};
    const memberUids: string[] = Array.isArray(hhData.memberUids) ? hhData.memberUids : [];
    const workspaceName: string = hhData.name || 'Shared Workspace';

    if (!memberUids.includes(uid)) {
      if (memberUids.length >= MAX_WORKSPACE_MEMBERS) {
        throw new HttpsError(
          'resource-exhausted',
          `This workspace already has the maximum of ${MAX_WORKSPACE_MEMBERS} members.`
        );
      }

      tx.update(hhRef, {
        memberUids: admin.firestore.FieldValue.arrayUnion(uid),
        ...(email ? { memberEmails: admin.firestore.FieldValue.arrayUnion(email) } : {}),
      });
    }

    tx.set(
      inviteRef,
      {
        code,
        householdId: hhRef.id,
        name: workspaceName,
      },
      { merge: true }
    );

    tx.set(
      userRef,
      {
        householdId: hhRef.id,
      },
      { merge: true }
    );

    return {
      ok: true,
      householdId: hhRef.id,
      workspaceName,
    };
  });

  return result;
});

/**
 * 2. Scheduled Reminder Dispatcher (runs every 5 minutes)
 * Checks tasks with pending reminders whose UTC ISO triggerAt <= now and pushes FCM
 * notifications to all registered devices (Android, Windows, Web) of targetUid,
 * pruning stale or unregistered FCM tokens automatically.
 */
export const dispatchScheduledReminders = onSchedule('every 5 minutes', async () => {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const tasksSnap = await db.collection('tasks').where('status', '==', 'todo').get();

  for (const docSnap of tasksSnap.docs) {
    try {
      const task = docSnap.data();
      const reminders: Array<{
        id: string;
        triggerAt: string;
        targetUid: string;
        sent: boolean;
        note?: string;
      }> = Array.isArray(task.reminders) ? task.reminders : [];

      let changed = false;
      const updatedReminders = [];

      for (const rem of reminders) {
        const triggerMs = rem.triggerAt ? Date.parse(rem.triggerAt) : NaN;
        if (!rem.sent && !Number.isNaN(triggerMs) && triggerMs <= nowMs) {
          try {
            const userRef = db.collection('users').doc(rem.targetUid);
            const userSnap = await userRef.get();
            const tokens: string[] = Array.isArray(userSnap.data()?.fcmTokens)
              ? userSnap.data()!.fcmTokens
              : [];

            if (tokens.length > 0) {
              const batchResp = await admin.messaging().sendEachForMulticast({
                tokens,
                notification: {
                  title: `Reminder: ${task.title}`,
                  body: rem.note || 'Scheduled task reminder from Bandwidth.',
                },
                data: {
                  taskId: docSnap.id,
                },
              });

              const deadTokens: string[] = [];
              batchResp.responses.forEach((resp, idx) => {
                const errCode = resp.error?.code;
                if (
                  errCode === 'messaging/registration-token-not-registered' ||
                  errCode === 'messaging/invalid-registration-token'
                ) {
                  deadTokens.push(tokens[idx]);
                }
              });

              if (deadTokens.length > 0) {
                await userRef.update({
                  fcmTokens: admin.firestore.FieldValue.arrayRemove(...deadTokens),
                });
              }
            }
          } catch (sendErr) {
            console.error(`Failed sending reminder ${rem.id} for task ${docSnap.id}:`, sendErr);
          }

          updatedReminders.push({ ...rem, sent: true });
          changed = true;
        } else {
          updatedReminders.push(rem);
        }
      }

      if (changed) {
        await docSnap.ref.update({ reminders: updatedReminders, updatedAt: nowIso });
      }
    } catch (taskErr) {
      console.error(`Failed processing reminders for task ${docSnap.id}:`, taskErr);
    }
  }
});

/**
 * 3. Workspace Bridge API (called server-to-server by Google Apps Script)
 * Supports:
 *  - action: "gmail_create_task" (from Gmail Add-on sidebar OR "To-Task" label poller)
 *  - action: "calendar_sync" (2-way sync between Firestore tasks & Google Calendar + external events)
 */
export const bridgeApi = onRequest({ secrets: [BRIDGE_SECRET], cors: false }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawHeader = req.headers['x-bridge-secret'];
  const providedSecret = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '';
  if (!secretsEqual(providedSecret, BRIDGE_SECRET.value())) {
    res.status(401).json({ error: 'Unauthorized bridge request' });
    return;
  }

  const { action, userEmail, payload } = req.body || {};
  if (!userEmail || !action) {
    res.status(400).json({ error: 'Missing action or userEmail' });
    return;
  }

  let authRecord: admin.auth.UserRecord;
  try {
    authRecord = await admin.auth().getUserByEmail(String(userEmail).trim());
  } catch {
    res.status(404).json({ error: `No authenticated Bandwidth user found for ${userEmail}` });
    return;
  }

  const userDoc = await db.collection('users').doc(authRecord.uid).get();
  if (!userDoc.exists) {
    res.status(404).json({ error: `No Bandwidth profile found for ${userEmail}` });
    return;
  }

  const user = userDoc.data() || {};
  const uid = authRecord.uid;
  const householdId: string = user.householdId;
  if (!householdId) {
    res.status(400).json({ error: 'User profile has no active workspace' });
    return;
  }
  const nowIso = new Date().toISOString();
  const safePayload = payload && typeof payload === 'object' ? payload : {};

  if (action === 'gmail_create_task') {
    let listId = safePayload.listId;
    if (!listId) {
      const listSnap = await db
        .collection('lists')
        .where('householdId', '==', householdId)
        .limit(1)
        .get();
      listId = listSnap.empty ? 'list-household' : listSnap.docs[0].id;
    }

    const taskId = `task-gmail-${Date.now().toString(36)}`;
    const newTask = {
      id: taskId,
      householdId,
      listId,
      isPrivate: Boolean(safePayload.isPrivate),
      ownerId: uid,
      assigneeId: safePayload.assigneeUid || uid,
      title: String(safePayload.title || 'Gmail Follow-up').trim(),
      notes: String(safePayload.notes || ''),
      tagIds: Array.isArray(safePayload.tagIds) ? safePayload.tagIds : [],
      subtasks: [],
      attachments: [],
      status: 'todo',
      scheduledDate: safePayload.scheduledDate || nowIso.slice(0, 10),
      scheduledTime: safePayload.scheduledTime || null,
      durationMinutes: safePayload.durationMinutes ? Number(safePayload.durationMinutes) : null,
      complexity: safePayload.complexity || null,
      bandwidthOverridePct:
        safePayload.bandwidthOverridePct !== undefined && safePayload.bandwidthOverridePct !== null
          ? Number(safePayload.bandwidthOverridePct)
          : null,
      actualBandwidthPct: null,
      recurrence: null,
      reminders: [],
      googleCalendarEventId: null,
      gmailSource: safePayload.gmailSource || null,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await db.collection('tasks').doc(taskId).set(newTask);
    res.status(200).json({ ok: true, taskId, task: newTask });
    return;
  }

  if (action === 'calendar_sync') {
    const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

    const calendarTaskUpdates: Array<{
      taskId: string;
      googleCalendarEventId: string;
      scheduledDate: string;
      scheduledTime: string | null;
      durationMinutes: number;
      deleted?: boolean;
    }> = Array.isArray(safePayload.taskUpdatesFromCalendar)
      ? safePayload.taskUpdatesFromCalendar
      : [];

    for (const upd of calendarTaskUpdates) {
      if (!upd?.taskId) continue;
      const ref = db.collection('tasks').doc(String(upd.taskId));
      const existingSnap = await ref.get();
      if (!existingSnap.exists || existingSnap.data()?.householdId !== householdId) {
        continue;
      }
      if (upd.deleted) {
        ops.push((batch) => batch.update(ref, { googleCalendarEventId: null, updatedAt: nowIso }));
      } else {
        ops.push((batch) =>
          batch.update(ref, {
            googleCalendarEventId: upd.googleCalendarEventId,
            scheduledDate: upd.scheduledDate,
            scheduledTime: upd.scheduledTime,
            durationMinutes: upd.durationMinutes,
            updatedAt: nowIso,
          })
        );
      }
    }

    const externalEvents: Array<{
      id: string;
      date: string;
      startTime: string;
      endTime: string;
      durationMinutes: number;
      title: string;
      calendarName: string;
    }> = Array.isArray(safePayload.externalEvents) ? safePayload.externalEvents : [];

    for (const ev of externalEvents) {
      if (!ev?.id) continue;
      const docId = `${uid}_${String(ev.id).replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const ref = db.collection('calendarEvents').doc(docId);
      ops.push((batch) =>
        batch.set(
          ref,
          {
            id: docId,
            uid,
            householdId,
            date: ev.date,
            startTime: ev.startTime,
            endTime: ev.endTime,
            durationMinutes: ev.durationMinutes,
            title: ev.title,
            complexity: user.bandwidth?.defaultCalendarComplexity || 'medium',
            excludeFromBandwidth: false,
            calendarName: ev.calendarName || 'Google Calendar',
            isAppManagedTask: false,
          },
          { merge: true }
        )
      );
    }

    if (ops.length > 0) {
      await commitInChunks(ops);
    }

    const tasksSnap = await db
      .collection('tasks')
      .where('householdId', '==', householdId)
      .where('assigneeId', '==', uid)
      .where('status', '==', 'todo')
      .get();

    const tasksForCalendar = tasksSnap.docs
      .map((d) => d.data())
      .filter((t) => Boolean(t.scheduledDate));

    res.status(200).json({ ok: true, tasksForCalendar });
    return;
  }

  res.status(400).json({ error: `Unknown action: ${action}` });
});

/**
 * 4. Daily Morning Briefing Dispatcher (Blaze Cloud Function, runs every 15 minutes)
 * For each user with morningBriefing enabled ('email', 'both', or 'in_app_banner'),
 * checks their local timezone & configured time (default 09:00), builds yesterday's
 * performance + today's/upcoming tasks summary, sends an email via Resend API when
 * RESEND_API_KEY is configured, and/or pushes a compact FCM headline banner.
 */
function getLocalDateAndMinutes(now: Date, timeZone: string): { dateStr: string; minutes: number } {
  const safeTz = timeZone || 'UTC';
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const dateStr = `${get('year')}-${get('month')}-${get('day')}`;
    const hour = Number(get('hour')) % 24;
    const minute = Number(get('minute'));
    return { dateStr, minutes: hour * 60 + minute };
  } catch {
    const iso = now.toISOString();
    return {
      dateStr: iso.slice(0, 10),
      minutes: now.getUTCHours() * 60 + now.getUTCMinutes(),
    };
  }
}

function shiftDateString(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

function parseTargetMinutes(hhmm: unknown): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '09:00').trim());
  if (!m) return 9 * 60;
  return Math.min(23, Math.max(0, Number(m[1]))) * 60 + Math.min(59, Math.max(0, Number(m[2])));
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const dispatchMorningBriefings = onSchedule('every 15 minutes', async () => {
  const now = new Date();
  const usersSnap = await db.collection('users').get();
  const resendApiKey = process.env.RESEND_API_KEY || '';
  const fromEmail = process.env.BRIEFING_FROM_EMAIL || 'Bandwidth <onboarding@resend.dev>';

  for (const userDoc of usersSnap.docs) {
    try {
      const user = userDoc.data() || {};
      const uid = userDoc.id;
      const mb = user.morningBriefing || {};
      const mode: string = mb.mode || 'in_app_banner';
      if (mode === 'off') continue;

      const tz: string = mb.timezone || 'UTC';
      const { dateStr: todayStr, minutes: nowMinutes } = getLocalDateAndMinutes(now, tz);
      if (mb.lastSentDate === todayStr) continue;

      const targetMinutes = parseTargetMinutes(mb.time);
      if (nowMinutes < targetMinutes) continue;

      const yesterdayStr = shiftDateString(todayStr, -1);
      const tomorrowStr = shiftDateString(todayStr, 1);
      const plus3Str = shiftDateString(todayStr, 3);

      const tasksSnap = await db
        .collection('tasks')
        .where('assigneeId', '==', uid)
        .get();

      const myTasks = tasksSnap.docs
        .map((d) => d.data())
        .filter((t) => t.assignmentStatus !== 'pending' && t.assignmentStatus !== 'declined');

      const yesterdayDone = myTasks.filter(
        (t) => t.status === 'done' && t.scheduledDate === yesterdayStr
      );
      const todayOpen = myTasks.filter(
        (t) => t.status === 'todo' && t.scheduledDate === todayStr
      );
      const overdueOpen = myTasks.filter(
        (t) => t.status === 'todo' && typeof t.scheduledDate === 'string' && t.scheduledDate < todayStr
      );
      const upcomingOpen = myTasks.filter(
        (t) =>
          t.status === 'todo' &&
          typeof t.scheduledDate === 'string' &&
          t.scheduledDate >= tomorrowStr &&
          t.scheduledDate <= plus3Str
      );

      const metricName: string = user.bandwidth?.metricName || 'Bandwidth';
      const firstName = String(user.displayName || 'there').split(' ')[0];
      const headlineTitle =
        todayOpen.length === 0
          ? `Good morning, ${firstName}! Clear slate today`
          : `Good morning, ${firstName}! ${todayOpen.length} ${
              todayOpen.length === 1 ? 'task' : 'tasks'
            } today`;
      const headlineBody = [
        overdueOpen.length > 0 ? `${overdueOpen.length} overdue` : null,
        `Yesterday: ${yesterdayDone.length} completed`,
        upcomingOpen.length > 0 ? `${upcomingOpen.length} coming up` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      // 1) Optional Email Delivery (when mode is 'email' or 'both' and RESEND_API_KEY is set)
      const recipientEmail = String(mb.emailTo || user.email || '').trim();
      if ((mode === 'email' || mode === 'both') && recipientEmail && resendApiKey) {
        const todayListHtml =
          todayOpen.length === 0
            ? '<p style="color:#5f6368;">No tasks scheduled yet for today.</p>'
            : `<ul>${todayOpen
                .slice(0, 12)
                .map((t) => `<li><strong>${escapeHtml(String(t.title || 'Task'))}</strong>${t.scheduledTime ? ` (${escapeHtml(String(t.scheduledTime))})` : ''}</li>`)
                .join('')}</ul>`;

        const upcomingListHtml =
          upcomingOpen.length === 0
            ? ''
            : `<h3>Coming Up (Next 3 Days)</h3><ul>${upcomingOpen
                .slice(0, 8)
                .map((t) => `<li>${escapeHtml(String(t.title || 'Task'))} — ${escapeHtml(String(t.scheduledDate || ''))}</li>`)
                .join('')}</ul>`;

        const html = `
          <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;color:#1f1f1f;">
            <h2 style="margin-bottom:4px;">${escapeHtml(headlineTitle)}</h2>
            <p style="color:#5f6368;margin-top:0;">${escapeHtml(metricName)} Daily Morning Briefing · ${escapeHtml(todayStr)}</p>
            <h3>Yesterday's Recap</h3>
            <p>You completed <strong>${yesterdayDone.length}</strong> ${yesterdayDone.length === 1 ? 'task' : 'tasks'} yesterday.</p>
            <h3>Today's Tasks (${todayOpen.length}${overdueOpen.length > 0 ? ` · ${overdueOpen.length} overdue` : ''})</h3>
            ${todayListHtml}
            ${upcomingListHtml}
            <p style="margin-top:20px;"><a href="https://bandwidth-tasks-app.web.app" style="color:#1a73e8;font-weight:600;">Open ${escapeHtml(metricName)}</a></p>
          </div>
        `;

        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [recipientEmail],
            subject: headlineTitle,
            html,
          }),
        });
      }

      // 2) Optional FCM Headline Banner Push (prunes dead tokens)
      const tokens: string[] = Array.isArray(user.fcmTokens) ? user.fcmTokens : [];
      if ((mode === 'in_app_banner' || mode === 'both') && tokens.length > 0) {
        const resp = await admin.messaging().sendEachForMulticast({
          tokens,
          notification: {
            title: headlineTitle,
            body: headlineBody,
          },
          data: {
            action: 'morning_briefing',
          },
        });
        const deadTokens: string[] = [];
        resp.responses.forEach((r, idx) => {
          if (!r.success) {
            const code = r.error?.code || '';
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token'
            ) {
              deadTokens.push(tokens[idx]);
            }
          }
        });
        if (deadTokens.length > 0) {
          await userDoc.ref.update({
            fcmTokens: admin.firestore.FieldValue.arrayRemove(...deadTokens),
          });
        }
      }

      await userDoc.ref.set(
        {
          morningBriefing: {
            ...mb,
            lastSentDate: todayStr,
          },
        },
        { merge: true }
      );
    } catch (err) {
      console.error(`Failed morning briefing for user ${userDoc.id}:`, err);
    }
  }
});

export {
  startGoogleCalendarOAuth,
  googleCalendarOAuthCallback,
  syncGoogleCalendar,
  pushTaskToGoogleCalendar,
  disconnectGoogleCalendarServer,
  scheduledGoogleCalendarSync,
  onTaskWrittenCalendarSync,
} from './calendarSync';
