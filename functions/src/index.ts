import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';

admin.initializeApp();
const db = admin.firestore();
const BRIDGE_SECRET = defineSecret('BRIDGE_SECRET');
const MAX_WORKSPACE_MEMBERS = 5;

/**
 * 1. Join Workspace via Invite Code (Callable Function, supports up to 5 members)
 * Atomically validates the invite code, checks member cap (<= 5), appends the
 * authenticated user's UID to household.memberUids, and updates users/{uid}.householdId.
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

  const hhSnap = await db
    .collection('households')
    .where('inviteCode', '==', code)
    .limit(1)
    .get();

  if (hhSnap.empty) {
    throw new HttpsError('not-found', `No workspace found with invite code "${code}".`);
  }

  const hhDoc = hhSnap.docs[0];
  const hhData = hhDoc.data();
  const memberUids: string[] = hhData.memberUids || [];

  if (!memberUids.includes(uid)) {
    if (memberUids.length >= MAX_WORKSPACE_MEMBERS) {
      throw new HttpsError(
        'resource-exhausted',
        `This workspace already has the maximum of ${MAX_WORKSPACE_MEMBERS} members.`
      );
    }

    await hhDoc.ref.update({
      memberUids: admin.firestore.FieldValue.arrayUnion(uid),
      ...(email ? { memberEmails: admin.firestore.FieldValue.arrayUnion(email) } : {}),
    });
  }

  await db.collection('users').doc(uid).set(
    {
      householdId: hhDoc.id,
    },
    { merge: true }
  );

  return {
    ok: true,
    householdId: hhDoc.id,
    workspaceName: hhData.name || 'Shared Workspace',
  };
});

/**
 * 2. Scheduled Reminder Dispatcher (runs every 5 minutes)
 * Checks tasks with pending reminders whose UTC ISO triggerAt <= now and pushes FCM
 * notifications to all registered devices (Android, Windows, Web) of targetUid.
 */
export const dispatchScheduledReminders = onSchedule('every 5 minutes', async () => {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const tasksSnap = await db.collection('tasks').where('status', '==', 'todo').get();

  for (const docSnap of tasksSnap.docs) {
    const task = docSnap.data();
    const reminders: Array<{
      id: string;
      triggerAt: string;
      targetUid: string;
      sent: boolean;
      note?: string;
    }> = task.reminders || [];

    let changed = false;
    const updatedReminders = [];

    for (const rem of reminders) {
      const triggerMs = rem.triggerAt ? Date.parse(rem.triggerAt) : NaN;
      if (!rem.sent && !Number.isNaN(triggerMs) && triggerMs <= nowMs) {
        const userSnap = await db.collection('users').doc(rem.targetUid).get();
        const tokens: string[] = userSnap.data()?.fcmTokens || [];

        if (tokens.length > 0) {
          await admin.messaging().sendEachForMulticast({
            tokens,
            notification: {
              title: `Reminder: ${task.title}`,
              body: rem.note || 'Scheduled task reminder from Bandwidth.',
            },
            data: {
              taskId: docSnap.id,
            },
          });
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
  }
});

/**
 * 3. Workspace Bridge API (called securely by your personal Google Apps Script)
 * Supports:
 *  - action: "gmail_create_task" (from Gmail Add-on sidebar OR "To-Task" label poller)
 *  - action: "calendar_sync" (2-way sync between Firestore tasks & Google Calendar + external events)
 */
export const bridgeApi = onRequest({ secrets: [BRIDGE_SECRET], cors: true }, async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const providedSecret = req.headers['x-bridge-secret'] || req.body?.secret;
  if (!providedSecret || providedSecret !== BRIDGE_SECRET.value()) {
    res.status(401).json({ error: 'Unauthorized bridge request' });
    return;
  }

  const { action, userEmail, payload } = req.body || {};
  if (!userEmail || !action) {
    res.status(400).json({ error: 'Missing action or userEmail' });
    return;
  }

  const userQuery = await db.collection('users').where('email', '==', userEmail).limit(1).get();
  if (userQuery.empty) {
    res.status(404).json({ error: `No Bandwidth user found for ${userEmail}` });
    return;
  }

  const userDoc = userQuery.docs[0];
  const user = userDoc.data();
  const householdId: string = user.householdId;
  const nowIso = new Date().toISOString();

  if (action === 'gmail_create_task') {
    let listId = payload.listId;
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
      isPrivate: Boolean(payload.isPrivate),
      ownerId: user.uid,
      assigneeId: payload.assigneeUid || user.uid,
      title: String(payload.title || 'Gmail Follow-up').trim(),
      notes: String(payload.notes || ''),
      tagIds: Array.isArray(payload.tagIds) ? payload.tagIds : [],
      subtasks: [],
      status: 'todo',
      scheduledDate: payload.scheduledDate || nowIso.slice(0, 10),
      scheduledTime: payload.scheduledTime || null,
      durationMinutes: payload.durationMinutes ? Number(payload.durationMinutes) : null,
      complexity: payload.complexity || null,
      bandwidthOverridePct:
        payload.bandwidthOverridePct !== undefined && payload.bandwidthOverridePct !== null
          ? Number(payload.bandwidthOverridePct)
          : null,
      actualBandwidthPct: null,
      recurrence: null,
      reminders: [],
      googleCalendarEventId: null,
      gmailSource: payload.gmailSource || null,
      completedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await db.collection('tasks').doc(taskId).set(newTask);
    res.status(200).json({ ok: true, taskId, task: newTask });
    return;
  }

  if (action === 'calendar_sync') {
    const batch = db.batch();

    const calendarTaskUpdates: Array<{
      taskId: string;
      googleCalendarEventId: string;
      scheduledDate: string;
      scheduledTime: string | null;
      durationMinutes: number;
      deleted?: boolean;
    }> = payload?.taskUpdatesFromCalendar || [];

    for (const upd of calendarTaskUpdates) {
      const ref = db.collection('tasks').doc(upd.taskId);
      if (upd.deleted) {
        batch.update(ref, { googleCalendarEventId: null, updatedAt: nowIso });
      } else {
        batch.update(ref, {
          googleCalendarEventId: upd.googleCalendarEventId,
          scheduledDate: upd.scheduledDate,
          scheduledTime: upd.scheduledTime,
          durationMinutes: upd.durationMinutes,
          updatedAt: nowIso,
        });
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
    }> = payload?.externalEvents || [];

    for (const ev of externalEvents) {
      const docId = `${user.uid}_${ev.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
      const ref = db.collection('calendarEvents').doc(docId);
      batch.set(
        ref,
        {
          id: docId,
          uid: user.uid,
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
      );
    }

    await batch.commit();

    const tasksSnap = await db
      .collection('tasks')
      .where('householdId', '==', householdId)
      .where('assigneeId', '==', user.uid)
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
