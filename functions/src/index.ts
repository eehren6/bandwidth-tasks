import * as crypto from 'node:crypto';
import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onRequest, onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import {
  getLocalDateAndMinutes,
  parseTargetMinutes,
  secretsEqual,
  shiftDateString,
} from './helpers';
import {
  buildMorningBriefingEmail,
  createGmailSmtpTransport,
  hasBriefingBeenSentForDate,
  resolveVerifiedBriefingRecipient,
  sendMorningBriefingEmail,
  SmtpSenderLike,
} from './briefingEmail';
import {
  buildRetiredHouseholdPatch,
  cleanupStorageForAccountDeletion,
} from './accountDeletion';
import {
  buildFallbackGeneralListDoc,
  MinimalListDoc,
  selectFallbackSharedListId,
} from './listCleanup';

admin.initializeApp();
const db = admin.firestore();
const BRIDGE_SECRET = defineSecret('BRIDGE_SECRET');
const SMTP_USER = defineSecret('SMTP_USER');
const SMTP_PASS = defineSecret('SMTP_PASS');
const MAX_WORKSPACE_MEMBERS = 5;
const MAX_BATCH_OPS = 450;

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
const JOIN_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const JOIN_RATE_LIMIT_MAX_ATTEMPTS = 10;
const INVITE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIN_SECURE_INVITE_CHARS = 10;

function generateSecureInviteCode(): string {
  const bytes = crypto.randomBytes(MIN_SECURE_INVITE_CHARS);
  let code = '';
  for (let i = 0; i < MIN_SECURE_INVITE_CHARS; i++) {
    code += INVITE_CODE_ALPHABET[bytes[i] % INVITE_CODE_ALPHABET.length];
  }
  return `BW-${code}`;
}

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

  // N5: Retire legacy 4-character invite codes — require 10+ random characters (e.g. BW-XXXXXXXXXX)
  const strippedCode = code.startsWith('BW-') ? code.slice(3) : code;
  if (strippedCode.length < MIN_SECURE_INVITE_CHARS) {
    throw new HttpsError(
      'failed-precondition',
      'This legacy short invite code has expired. Ask a workspace member to tap "Rotate Code" in Settings to generate a secure 10-character code.'
    );
  }

  // Per-user rate limit to prevent invite-code brute forcing
  const rateRef = db.collection('joinRateLimits').doc(uid);
  const nowMs = Date.now();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const rawAttempts: unknown[] = Array.isArray(snap.data()?.attempts) ? snap.data()!.attempts : [];
    const recent = rawAttempts.filter(
      (ts): ts is number => typeof ts === 'number' && nowMs - ts < JOIN_RATE_LIMIT_WINDOW_MS
    );
    if (recent.length >= JOIN_RATE_LIMIT_MAX_ATTEMPTS) {
      throw new HttpsError(
        'resource-exhausted',
        'Too many workspace join attempts. Please wait a few minutes and try again.'
      );
    }
    tx.set(rateRef, { attempts: [...recent, nowMs], updatedAt: new Date(nowMs).toISOString() });
  });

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
    // Firestore transactions require all reads before any writes
    const [hhSnap, userSnap, existingInviteSnap] = await Promise.all([
      tx.get(hhRef),
      tx.get(userRef),
      tx.get(inviteRef),
    ]);

    if (!hhSnap.exists) {
      throw new HttpsError('not-found', `No workspace found with invite code "${code}".`);
    }

    const hhData = hhSnap.data() || {};
    const memberUids: string[] = Array.isArray(hhData.memberUids) ? hhData.memberUids : [];
    const currentInviteCode =
      typeof hhData.inviteCode === 'string' ? hhData.inviteCode.trim().toUpperCase() : '';
    if (memberUids.length === 0 || currentInviteCode !== code) {
      throw new HttpsError('not-found', `Invite code "${code}" is no longer active.`);
    }
    const workspaceName: string = hhData.name || 'Shared Workspace';
    const prevHouseholdId =
      typeof userSnap.data()?.householdId === 'string' ? userSnap.data()!.householdId : null;

    let prevHhRef: FirebaseFirestore.DocumentReference | null = null;
    let prevHhSnap: FirebaseFirestore.DocumentSnapshot | null = null;
    if (prevHouseholdId && prevHouseholdId !== hhRef.id) {
      prevHhRef = db.collection('households').doc(prevHouseholdId);
      prevHhSnap = await tx.get(prevHhRef);
    }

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

    // Atomically leave the previous workspace so member counts and read access stay accurate.
    // For solo workspaces, retire the doc in place (empty memberUids + delete invite) rather than
    // deleting the household doc, so nobody can re-create that ID and read leftover shared data.
    if (prevHhRef && prevHhSnap?.exists) {
      const prevData = prevHhSnap.data() || {};
      const prevMembers: string[] = Array.isArray(prevData.memberUids) ? prevData.memberUids : [];
      if (prevMembers.includes(uid)) {
        const remainingMembers = prevMembers.filter((id) => id !== uid);
        if (remainingMembers.length === 0) {
          tx.update(prevHhRef, {
            memberUids: [],
            memberEmails: [],
            inviteCode: '',
          });
          if (typeof prevData.inviteCode === 'string' && prevData.inviteCode.trim()) {
            tx.delete(db.collection('invites').doc(prevData.inviteCode.trim()));
          }
        } else {
          tx.update(prevHhRef, {
            memberUids: admin.firestore.FieldValue.arrayRemove(uid),
            ...(email ? { memberEmails: admin.firestore.FieldValue.arrayRemove(email) } : {}),
          });
        }
      }
    }

    if (!existingInviteSnap.exists) {
      tx.set(inviteRef, {
        code,
        householdId: hhRef.id,
        name: workspaceName,
      });
    }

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
  const householdMembersCache = new Map<string, Set<string>>();

  const getHouseholdMembers = async (householdId: string | undefined): Promise<Set<string>> => {
    if (!householdId) return new Set();
    const cached = householdMembersCache.get(householdId);
    if (cached) return cached;
    const hhSnap = await db.collection('households').doc(householdId).get();
    const rawMembers = hhSnap.exists ? hhSnap.data()?.memberUids : [];
    const set = new Set<string>(Array.isArray(rawMembers) ? rawMembers : []);
    householdMembersCache.set(householdId, set);
    return set;
  };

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
      let members: Set<string> | null = null;

      for (const rem of reminders) {
        const triggerMs = rem.triggerAt ? Date.parse(rem.triggerAt) : NaN;
        if (!rem.sent && !Number.isNaN(triggerMs) && triggerMs <= nowMs) {
          if (members === null) {
            members = await getHouseholdMembers(task.householdId);
          }
          if (!rem.targetUid || !members.has(rem.targetUid)) {
            console.warn(
              `Skipping reminder ${rem.id} on task ${docSnap.id}: targetUid ${rem.targetUid} is not a member of household ${task.householdId}`
            );
            updatedReminders.push({ ...rem, sent: true });
            changed = true;
            continue;
          }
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
        await docSnap.ref.update({
          reminders: updatedReminders,
          updatedByUid: 'system',
          updatedAt: nowIso,
        });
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
  const hhSnap = await db.collection('households').doc(householdId).get();
  const hhMembers = new Set<string>(
    Array.isArray(hhSnap.data()?.memberUids) ? (hhSnap.data()!.memberUids as string[]) : []
  );
  if (!hhMembers.has(uid)) {
    res.status(403).json({ error: 'User is not a member of their configured workspace' });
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
    const requestedAssigneeUid =
      typeof safePayload.assigneeUid === 'string' && safePayload.assigneeUid.trim()
        ? safePayload.assigneeUid.trim()
        : uid;
    const validAssigneeUid = hhMembers.has(requestedAssigneeUid) ? requestedAssigneeUid : uid;
    const newTask = {
      id: taskId,
      householdId,
      listId,
      isPrivate: Boolean(safePayload.isPrivate),
      ownerId: uid,
      assigneeId: validAssigneeUid,
      assignmentStatus: validAssigneeUid === uid ? 'accepted' : 'pending',
      assignedByUid: validAssigneeUid === uid ? null : uid,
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
      updatedByUid: 'system',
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
      lastUpdatedAt?: string | null;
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
      const existingTask = existingSnap.data() || {};
      if (upd.deleted) {
        ops.push((batch) =>
          batch.update(ref, {
            googleCalendarEventId: null,
            updatedByUid: 'system',
            updatedAt: nowIso,
          })
        );
      } else {
        // Only apply Calendar schedule edits if Calendar was modified AFTER the task's last app update
        const calUpdatedMs = upd.lastUpdatedAt ? Date.parse(upd.lastUpdatedAt) : NaN;
        const taskUpdatedMs = existingTask.updatedAt ? Date.parse(String(existingTask.updatedAt)) : 0;
        if (Number.isNaN(calUpdatedMs) || calUpdatedMs <= taskUpdatedMs + 5000) {
          continue;
        }
        ops.push((batch) =>
          batch.update(ref, {
            googleCalendarEventId: upd.googleCalendarEventId,
            scheduledDate: upd.scheduledDate,
            scheduledTime: upd.scheduledTime,
            durationMinutes: upd.durationMinutes,
            updatedByUid: 'system',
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

    const windowStartDate =
      typeof safePayload.windowStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(safePayload.windowStartDate)
        ? safePayload.windowStartDate
        : nowIso.slice(0, 10);
    const windowEndDate =
      typeof safePayload.windowEndDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(safePayload.windowEndDate)
        ? safePayload.windowEndDate
        : shiftDateString(windowStartDate, 14);

    const tasksForCalendar = tasksSnap.docs
      .map((d) => d.data())
      .filter(
        (t) =>
          typeof t.scheduledDate === 'string' &&
          t.scheduledDate >= windowStartDate &&
          t.scheduledDate <= windowEndDate
      );

    res.status(200).json({ ok: true, tasksForCalendar });
    return;
  }

  res.status(400).json({ error: `Unknown action: ${action}` });
});

/**
 * 4. Daily Morning Briefing Dispatcher (Blaze Cloud Function, runs every 15 minutes)
 * For each user with morningBriefing enabled ('email', 'both', or 'in_app_banner'),
 * checks their local timezone & configured time (default 09:00), builds yesterday's
 * performance + today's/upcoming tasks summary, sends an email via Gmail SMTP
 * (configured once via Firebase Secrets SMTP_USER + SMTP_PASS, with optional Resend fallback),
 * and/or pushes a compact FCM headline banner.
 */
export const dispatchMorningBriefings = onSchedule(
  {
    schedule: 'every 15 minutes',
    secrets: [SMTP_USER, SMTP_PASS],
  },
  async () => {
    const now = new Date();
    const usersSnap = await db.collection('users').get();
    const smtpUser = (SMTP_USER.value() || '').trim();
    const smtpPass = (SMTP_PASS.value() || '').replace(/\s+/g, '');
    const smtpFrom = (
      process.env.BRIEFING_FROM_EMAIL ||
      (smtpUser ? `Bandwidth <${smtpUser}>` : '')
    ).trim();
    const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
    const resendFrom = (
      process.env.BRIEFING_FROM_EMAIL || 'Bandwidth <onboarding@resend.dev>'
    ).trim();

    let smtpTransport: SmtpSenderLike | null = null;
    if (smtpUser && smtpPass) {
      smtpTransport = createGmailSmtpTransport(smtpUser, smtpPass);
    }

    try {
      for (const userDoc of usersSnap.docs) {
        try {
          const user = userDoc.data() || {};
          const uid = userDoc.id;
          const mb = user.morningBriefing || {};
          const mode: string = mb.mode || 'in_app_banner';
          if (mode === 'off') continue;

          const tz: string = mb.timezone || user.timezone || 'UTC';
          const { dateStr: todayStr, minutes: nowMinutes } = getLocalDateAndMinutes(now, tz);

          const wantsEmail = mode === 'email' || mode === 'both';
          const wantsPush = mode === 'in_app_banner' || mode === 'both';
          if (!wantsEmail && !wantsPush) continue;

          // Check target time before reading briefingDeliveryState/{uid} to avoid
          // unnecessary Firestore reads before the user's scheduled briefing window.
          const targetMinutes = parseTargetMinutes(mb.time);
          if (nowMinutes < targetMinutes) continue;

          // H1: Read authoritative delivery state from server-only briefingDeliveryState/{uid},
          // and also honor legacy user-doc dates on deploy day to prevent duplicate sends.
          // Reading legacy fields here is safe: they can only suppress sends, never trigger extra ones.
          const deliveryRef = db.collection('briefingDeliveryState').doc(uid);
          const deliverySnap = await deliveryRef.get();
          const deliveryState = deliverySnap.exists ? deliverySnap.data() || {} : {};

          const emailAlreadySent =
            hasBriefingBeenSentForDate(deliveryState.lastEmailSentDate, todayStr) ||
            hasBriefingBeenSentForDate(mb.lastEmailSentDate, todayStr) ||
            hasBriefingBeenSentForDate(mb.lastSentDate, todayStr);
          const pushAlreadySent =
            hasBriefingBeenSentForDate(deliveryState.lastPushSentDate, todayStr) ||
            hasBriefingBeenSentForDate(mb.lastPushSentDate, todayStr) ||
            hasBriefingBeenSentForDate(mb.lastSentDate, todayStr);

          const emailNotSentToday = !emailAlreadySent;
          const pushNotSentToday = !pushAlreadySent;

          if ((!wantsEmail || !emailNotSentToday) && (!wantsPush || !pushNotSentToday)) continue;

          // H1 (Decision 2A): Resolve recipient strictly from verified Firebase Auth email
          let recipientEmail: string | null = null;
          if (wantsEmail && emailNotSentToday) {
            const authUser = await admin.auth().getUser(uid).catch((err) => {
              console.warn(`Morning briefing: failed to look up Firebase Auth user ${uid}:`, err);
              return null;
            });
            recipientEmail = resolveVerifiedBriefingRecipient(authUser);
            if (!recipientEmail) {
              console.info(
                `Morning briefing email skipped for ${uid}: no verified Firebase Auth email.`
              );
            }
          }

          const needsEmail = wantsEmail && emailNotSentToday && Boolean(recipientEmail);
          const needsPush = wantsPush && pushNotSentToday;

          if (!needsEmail && !needsPush) continue;

          const yesterdayStr = shiftDateString(todayStr, -1);
          const tomorrowStr = shiftDateString(todayStr, 1);
          const plus3Str = shiftDateString(todayStr, 3);

          const tasksSnap = await db
            .collection('tasks')
            .where('assigneeId', '==', uid)
            .get();

          const myTasks = tasksSnap.docs
            .map((d) => d.data())
            .filter(
              (t) =>
                t.assignmentStatus !== 'pending' &&
                t.assignmentStatus !== 'declined'
            );

          const yesterdayDone = myTasks.filter(
            (t) => t.status === 'done' && t.scheduledDate === yesterdayStr
          );
          const activeOpen = myTasks.filter(
            (t) => t.status === 'todo' && !t.archived && !t.isSomeday
          );
          const todayOpen = activeOpen.filter((t) => t.scheduledDate === todayStr);
          const overdueOpen = activeOpen.filter(
            (t) => typeof t.scheduledDate === 'string' && t.scheduledDate < todayStr
          );
          const upcomingOpen = activeOpen.filter(
            (t) =>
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

          let emailDelivered = false;
          let pushDelivered = false;

          // 1) Optional Email Delivery (Gmail SMTP primary, Resend fallback)
          if (needsEmail && recipientEmail) {
            const builtEmail = buildMorningBriefingEmail({
              headlineTitle,
              metricName,
              todayStr,
              yesterdayDoneCount: yesterdayDone.length,
              todayOpen: todayOpen.map((t) => ({
                title: String(t.title || 'Task'),
                scheduledTime: typeof t.scheduledTime === 'string' ? t.scheduledTime : null,
              })),
              overdueOpenCount: overdueOpen.length,
              upcomingOpen: upcomingOpen.map((t) => ({
                title: String(t.title || 'Task'),
                scheduledDate: typeof t.scheduledDate === 'string' ? t.scheduledDate : null,
              })),
            });

            const emailRes = await sendMorningBriefingEmail({
              to: recipientEmail,
              email: builtEmail,
              smtpTransport,
              smtpFrom,
              resendApiKey,
              resendFrom,
            });
            if (emailRes.ok) {
              emailDelivered = true;
            } else {
              console.warn(
                `Morning briefing email not sent for ${uid} (${emailRes.provider}): ${emailRes.error}`
              );
            }
          }

          // 2) Optional FCM Headline Banner Push (prunes dead tokens)
          const tokens: string[] = Array.isArray(user.fcmTokens) ? user.fcmTokens : [];
          if (needsPush && tokens.length > 0) {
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
            pushDelivered = resp.successCount > 0;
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

          // H1: Persist delivery timestamps in server-only briefingDeliveryState/{uid}.
          const deliveryPatch: Record<string, unknown> = {};
          if (emailDelivered) {
            deliveryPatch.lastEmailSentDate = todayStr;
          }
          if (needsPush && (pushDelivered || mode === 'in_app_banner')) {
            deliveryPatch.lastPushSentDate = todayStr;
          }

          if (Object.keys(deliveryPatch).length > 0) {
            deliveryPatch.updatedAt = now.toISOString();
            await deliveryRef.set(deliveryPatch, { merge: true });
          }
        } catch (err) {
          console.error(`Failed morning briefing for user ${userDoc.id}:`, err);
        }
      }
    } finally {
      smtpTransport?.close?.();
    }
  }
);

const TEST_EMAIL_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const TEST_EMAIL_RATE_LIMIT_MAX_ATTEMPTS = 3;

/**
 * 4b. Send Test Morning Briefing Email (Callable Function)
 * Lets a signed-in user send an on-demand test briefing email from Settings
 * (rate-limited per UID and restricted to the user's verified account email or
 * their saved morningBriefing.emailTo to prevent open-relay abuse).
 */
export const sendTestMorningBriefingEmail = onCall(
  {
    secrets: [SMTP_USER, SMTP_PASS],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'You must be signed in to send a test email.');
    }

    const uid = request.auth.uid;

    // Per-user rate limit (3 test sends per 15 minutes) to prevent spam/quota exhaustion
    const rateRef = db.collection('testEmailRateLimits').doc(uid);
    const nowMs = Date.now();
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const rawAttempts: unknown[] = Array.isArray(snap.data()?.attempts)
        ? snap.data()!.attempts
        : [];
      const recent = rawAttempts.filter(
        (ts): ts is number =>
          typeof ts === 'number' && nowMs - ts < TEST_EMAIL_RATE_LIMIT_WINDOW_MS
      );
      if (recent.length >= TEST_EMAIL_RATE_LIMIT_MAX_ATTEMPTS) {
        throw new HttpsError(
          'resource-exhausted',
          'Too many test emails sent recently. Please wait 15 minutes and try again.'
        );
      }
      tx.set(rateRef, { attempts: [...recent, nowMs], updatedAt: new Date(nowMs).toISOString() });
    });

    const userSnap = await db.collection('users').doc(uid).get();
    const user = userSnap.data() || {};
    const mb = user.morningBriefing || {};

    // H1 (Decision 2A): Always deliver exclusively to the authenticated user's verified Firebase Auth email.
    const recipientEmail = resolveVerifiedBriefingRecipient({
      email: typeof request.auth.token.email === 'string' ? request.auth.token.email : null,
      emailVerified: request.auth.token.email_verified === true,
    });
    if (!recipientEmail) {
      throw new HttpsError(
        'failed-precondition',
        'A verified Google account email address is required to receive morning briefing emails.'
      );
    }

    const requestedTz =
      typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : '';
    const tz: string = requestedTz || mb.timezone || user.timezone || 'UTC';
    const { dateStr: todayStr } = getLocalDateAndMinutes(new Date(), tz);
    const yesterdayStr = shiftDateString(todayStr, -1);
    const tomorrowStr = shiftDateString(todayStr, 1);
    const plus3Str = shiftDateString(todayStr, 3);

    const tasksSnap = await db.collection('tasks').where('assigneeId', '==', uid).get();
    const myTasks = tasksSnap.docs
      .map((d) => d.data())
      .filter((t) => t.assignmentStatus !== 'pending' && t.assignmentStatus !== 'declined');

    const yesterdayDone = myTasks.filter(
      (t) => t.status === 'done' && t.scheduledDate === yesterdayStr
    );
    const activeOpen = myTasks.filter((t) => t.status === 'todo' && !t.archived && !t.isSomeday);
    const todayOpen = activeOpen.filter((t) => t.scheduledDate === todayStr);
    const overdueOpen = activeOpen.filter(
      (t) => typeof t.scheduledDate === 'string' && t.scheduledDate < todayStr
    );
    const upcomingOpen = activeOpen.filter(
      (t) =>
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

    const builtEmail = buildMorningBriefingEmail({
      headlineTitle,
      metricName,
      todayStr,
      yesterdayDoneCount: yesterdayDone.length,
      todayOpen: todayOpen.map((t) => ({
        title: String(t.title || 'Task'),
        scheduledTime: typeof t.scheduledTime === 'string' ? t.scheduledTime : null,
      })),
      overdueOpenCount: overdueOpen.length,
      upcomingOpen: upcomingOpen.map((t) => ({
        title: String(t.title || 'Task'),
        scheduledDate: typeof t.scheduledDate === 'string' ? t.scheduledDate : null,
      })),
    });

    const smtpUser = (SMTP_USER.value() || '').trim();
    const smtpPass = (SMTP_PASS.value() || '').replace(/\s+/g, '');
    const smtpFrom = (
      process.env.BRIEFING_FROM_EMAIL ||
      (smtpUser ? `Bandwidth <${smtpUser}>` : '')
    ).trim();
    const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
    const resendFrom = (
      process.env.BRIEFING_FROM_EMAIL || 'Bandwidth <onboarding@resend.dev>'
    ).trim();

    let smtpTransport: SmtpSenderLike | null = null;
    if (smtpUser && smtpPass) {
      smtpTransport = createGmailSmtpTransport(smtpUser, smtpPass);
    }

    try {
      const emailRes = await sendMorningBriefingEmail({
        to: recipientEmail,
        email: builtEmail,
        smtpTransport,
        smtpFrom,
        resendApiKey,
        resendFrom,
      });

      if (!emailRes.ok) {
        console.warn(`Test briefing email failed for ${uid} (${emailRes.provider}): ${emailRes.error}`);
        throw new HttpsError(
          'failed-precondition',
          'Could not send test briefing email. Check your Gmail SMTP configuration and try again.'
        );
      }

      return { ok: true, to: recipientEmail, provider: emailRes.provider };
    } finally {
      smtpTransport?.close?.();
    }
  }
);

/**
 * 5. Permanent Account & Data Deletion (Callable Function)
 * Removes the authenticated user's personal Bandwidth data, private items,
 * Google Calendar tokens, solo workspace (or membership in a shared workspace),
 * user profile, and Firebase Auth account.
 */
export const deleteUserAccount = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in to delete your account.');
  }

  const uid = request.auth.uid;
  const email = request.auth.token.email || '';
  const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

  // 1. Revoke & delete server-side Google Calendar & Drive OAuth tokens if present
  const secretRef = db.collection('calendarSecrets').doc(uid);
  const driveSecretRef = db.collection('driveSecrets').doc(uid);
  const [secretSnap, driveSecretSnap] = await Promise.all([
    secretRef.get(),
    driveSecretRef.get(),
  ]);
  let revokedOAuthGrant = false;
  if (secretSnap.exists) {
    const secretData = secretSnap.data() || {};
    const token = secretData.refreshToken || secretData.accessToken;
    if (typeof token === 'string' && token) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
        method: 'POST',
      }).catch(() => undefined);
      revokedOAuthGrant = true;
    }
    ops.push((batch) => batch.delete(secretRef));
  }
  if (driveSecretSnap.exists) {
    const driveSecretData = driveSecretSnap.data() || {};
    const driveToken = driveSecretData.refreshToken || driveSecretData.accessToken;
    if (!revokedOAuthGrant && typeof driveToken === 'string' && driveToken) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(driveToken)}`, {
        method: 'POST',
      }).catch(() => undefined);
    }
    ops.push((batch) => batch.delete(driveSecretRef));
  }

  // 2. Delete strictly personal collections (dailyOverrides, calendarEvents)
  const [overridesSnap, calEventsSnap, userSnap] = await Promise.all([
    db.collection('dailyOverrides').where('uid', '==', uid).get(),
    db.collection('calendarEvents').where('uid', '==', uid).get(),
    db.collection('users').doc(uid).get(),
  ]);
  overridesSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
  calEventsSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));

  const householdId = userSnap.exists ? String(userSnap.data()?.householdId || '') : '';
  let storageCleanupPlan:
    | {
        householdId: string;
        isSoloWorkspace: true;
      }
    | {
        householdId: string;
        isSoloWorkspace: false;
        deletedPrivateDocs: Array<Record<string, unknown>>;
        remainingDocs: Array<Record<string, unknown>>;
      }
    | null = null;

  // 3. Clean up solo workspace or remove user from shared workspace
  if (householdId) {
    const hhRef = db.collection('households').doc(householdId);
    const hhSnap = await hhRef.get();
    if (hhSnap.exists) {
      const hhData = hhSnap.data() || {};
      const memberUids: string[] = Array.isArray(hhData.memberUids) ? hhData.memberUids : [];
      // Security (N4): never touch a household unless the authenticated user is actually a member
      if (!memberUids.includes(uid)) {
        // Skip workspace cleanup for non-member / retired household references
      } else {
        const remainingUids = memberUids.filter((id) => id !== uid);

        if (remainingUids.length === 0) {
          // Solo workspace: delete all workspace collections and invite code,
          // and retire the household doc in place (S6) so its ID cannot be reclaimed.
          const [tasksSnap, listsSnap, noteListsSnap, notesSnap, tagsSnap] = await Promise.all([
            db.collection('tasks').where('householdId', '==', householdId).get(),
            db.collection('lists').where('householdId', '==', householdId).get(),
            db.collection('noteLists').where('householdId', '==', householdId).get(),
            db.collection('notes').where('householdId', '==', householdId).get(),
            db.collection('tags').where('householdId', '==', householdId).get(),
          ]);
          tasksSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
          listsSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
          noteListsSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
          notesSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
          tagsSnap.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));

          if (typeof hhData.inviteCode === 'string' && hhData.inviteCode) {
            ops.push((batch) => batch.delete(db.collection('invites').doc(hhData.inviteCode)));
          }
          ops.push((batch) => batch.update(hhRef, buildRetiredHouseholdPatch()));
          storageCleanupPlan = { householdId, isSoloWorkspace: true };
        } else {
          // Shared workspace: delete private items owned by uid, reassign remaining shared tasks,
          // and ref-count Storage attachments against all remaining household tasks & notes.
          const [allTasksSnap, allNotesSnap, ownedLists, ownedNoteLists] = await Promise.all([
            db.collection('tasks').where('householdId', '==', householdId).get(),
            db.collection('notes').where('householdId', '==', householdId).get(),
            db.collection('lists').where('householdId', '==', householdId).where('ownerId', '==', uid).where('isPrivate', '==', true).get(),
            db.collection('noteLists').where('householdId', '==', householdId).where('ownerId', '==', uid).where('isPrivate', '==', true).get(),
          ]);

          const deletedPrivateDocs: Array<Record<string, unknown>> = [];
          const remainingDocs: Array<Record<string, unknown>> = [];
          const fallbackUid = remainingUids[0];
          const nowIso = new Date().toISOString();

          for (const d of allTasksSnap.docs) {
            const data = d.data() || {};
            if (data.ownerId === uid && data.isPrivate === true) {
              ops.push((batch) => batch.delete(d.ref));
              deletedPrivateDocs.push(data);
            } else {
              remainingDocs.push(data);
              if (data.assigneeId === uid && data.isPrivate !== true) {
                ops.push((batch) =>
                  batch.update(d.ref, {
                    assigneeId: fallbackUid,
                    updatedByUid: 'system',
                    updatedAt: nowIso,
                  })
                );
              }
            }
          }

          for (const d of allNotesSnap.docs) {
            const data = d.data() || {};
            if (data.ownerId === uid && data.isPrivate === true) {
              ops.push((batch) => batch.delete(d.ref));
              deletedPrivateDocs.push(data);
            } else {
              remainingDocs.push(data);
            }
          }

          ownedLists.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));
          ownedNoteLists.docs.forEach((d) => ops.push((batch) => batch.delete(d.ref)));

          const remainingEmails = Array.isArray(hhData.memberEmails)
            ? (hhData.memberEmails as string[]).filter((e) => e !== email)
            : [];
          ops.push((batch) =>
            batch.update(hhRef, {
              memberUids: remainingUids,
              memberEmails: remainingEmails,
            })
          );

          storageCleanupPlan = {
            householdId,
            isSoloWorkspace: false,
            deletedPrivateDocs,
            remainingDocs,
          };
        }
      }
    }
  }

  // 4. Delete user profile doc & server-only per-user state docs
  if (userSnap.exists) {
    ops.push((batch) => batch.delete(userSnap.ref));
  }
  ops.push((batch) => batch.delete(db.collection('briefingDeliveryState').doc(uid)));
  ops.push((batch) => batch.delete(db.collection('icsSyncRateLimits').doc(uid)));
  ops.push((batch) => batch.delete(db.collection('driveSyncRateLimits').doc(uid)));
  ops.push((batch) => batch.delete(db.collection('testEmailRateLimits').doc(uid)));
  ops.push((batch) => batch.delete(db.collection('joinRateLimits').doc(uid)));
  ops.push((batch) => batch.delete(db.collection('sharedUpdateActorRateLimits').doc(uid)));

  if (ops.length > 0) {
    await commitInChunks(ops);
  }

  // 4b. Clean up Firebase Storage attachments (S6)
  if (storageCleanupPlan) {
    try {
      await cleanupStorageForAccountDeletion({
        bucket: admin.storage().bucket(),
        ...storageCleanupPlan,
      });
    } catch (err) {
      console.warn(`Storage cleanup failed during deleteUserAccount for ${uid}:`, err);
    }
  }

  // 5. Delete Firebase Auth account
  await admin.auth().deleteUser(uid);

  return { ok: true };
});

/**
 * 7. Rotate Workspace Invite Code (N5)
 * Generates a fresh 10-character code, updates households/{id}.inviteCode,
 * writes /invites/{newCode}, and deletes /invites/{oldCode} atomically.
 */
export const rotateWorkspaceInviteCode = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'You must be signed in to rotate your workspace invite code.');
  }
  const uid = request.auth.uid;
  const userSnap = await db.collection('users').doc(uid).get();
  const householdId = typeof userSnap.data()?.householdId === 'string' ? userSnap.data()!.householdId : '';
  if (!householdId) {
    throw new HttpsError('failed-precondition', 'No active workspace found for your account.');
  }

  const hhRef = db.collection('households').doc(householdId);
  const newCode = generateSecureInviteCode();
  const newInviteRef = db.collection('invites').doc(newCode);

  await db.runTransaction(async (tx) => {
    const hhSnap = await tx.get(hhRef);
    if (!hhSnap.exists) {
      throw new HttpsError('not-found', 'Workspace not found.');
    }
    const hhData = hhSnap.data() || {};
    const memberUids: string[] = Array.isArray(hhData.memberUids) ? hhData.memberUids : [];
    if (!memberUids.includes(uid)) {
      throw new HttpsError('permission-denied', 'You are not a member of this workspace.');
    }
    const oldCode = typeof hhData.inviteCode === 'string' ? hhData.inviteCode.trim() : '';
    const workspaceName = typeof hhData.name === 'string' && hhData.name ? hhData.name : 'Shared Workspace';

    tx.update(hhRef, { inviteCode: newCode });
    tx.set(newInviteRef, {
      code: newCode,
      householdId,
      name: workspaceName,
    });
    if (oldCode && oldCode !== newCode) {
      tx.delete(db.collection('invites').doc(oldCode));
    }
  });

  return { ok: true, inviteCode: newCode };
});

/**
 * 9. Re-home Orphan Tasks When a Task List is Deleted (D2)
 * When any workspace list is deleted, another member's private tasks in that list
 * cannot be seen or updated by the deleter's client. This server trigger re-homes
 * any remaining tasks whose `listId === deletedListId` to the household's fallback
 * non-private list (creating a non-private "General" list on demand if none exist).
 */
export const onListDeletedRehomeOrphanTasks = onDocumentDeleted('lists/{listId}', async (event) => {
  const deletedSnap = event.data;
  if (!deletedSnap?.exists) return;

  const deletedListId = event.params.listId;
  const deletedData = deletedSnap.data() || {};
  const householdId = typeof deletedData.householdId === 'string' ? deletedData.householdId : '';
  if (!householdId) return;

  // Check if the household is still active (skip retired/deleted solo workspaces)
  const hhSnap = await db.collection('households').doc(householdId).get();
  if (!hhSnap.exists) return;
  const memberUids = Array.isArray(hhSnap.data()?.memberUids) ? hhSnap.data()!.memberUids : [];
  if (memberUids.length === 0) return;

  const orphanTasksSnap = await db
    .collection('tasks')
    .where('householdId', '==', householdId)
    .where('listId', '==', deletedListId)
    .get();
  if (orphanTasksSnap.empty) return;

  const remainingListsSnap = await db
    .collection('lists')
    .where('householdId', '==', householdId)
    .where('isPrivate', '==', false)
    .get();
  const remainingLists: MinimalListDoc[] = remainingListsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<MinimalListDoc, 'id'>),
  }));

  let fallbackListId = selectFallbackSharedListId(remainingLists, deletedListId);
  const ops: Array<(batch: FirebaseFirestore.WriteBatch) => void> = [];

  if (!fallbackListId) {
    const newListRef = db.collection('lists').doc();
    fallbackListId = newListRef.id;
    const ownerId =
      typeof deletedData.ownerId === 'string' && deletedData.ownerId
        ? deletedData.ownerId
        : String(memberUids[0] || 'system');
    ops.push((batch) =>
      batch.set(
        newListRef,
        buildFallbackGeneralListDoc({
          listId: fallbackListId!,
          householdId,
          ownerId,
        })
      )
    );
  }

  const nowIso = new Date().toISOString();
  for (const taskDoc of orphanTasksSnap.docs) {
    ops.push((batch) =>
      batch.update(taskDoc.ref, {
        listId: fallbackListId,
        updatedByUid: 'system',
        updatedAt: nowIso,
      })
    );
  }

  await commitInChunks(ops);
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

export {
  addIcsCalendarFeed,
  removeIcsCalendarFeed,
  toggleIcsCalendarFeed,
  syncIcsCalendarFeeds,
} from './icsSync';

export {
  onTaskWrittenRecurringSpawn,
  rolloverExpiredRecurringTasksServer,
} from './recurringTasks';

export {
  onNoteWrittenSharedUpdate,
  onTaskWrittenSharedUpdate,
} from './sharedUpdateNotifications';

export {
  startGoogleDriveOAuth,
  syncGoogleDriveSnapshot,
  updateGoogleDriveSyncSettings,
  disconnectGoogleDriveServer,
  onTaskWrittenDriveDirty,
  onNoteWrittenDriveDirty,
  scheduledGoogleDriveSnapshotSync,
} from './driveSync';
