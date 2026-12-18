import * as admin from 'firebase-admin';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

export const DEFAULT_UPDATE_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
export const ITEM_ADDED_COOLDOWN_MS = 30 * 1000; // 30 seconds when new checklist/subtask item added

export interface MinimalNoteDoc {
  householdId?: string;
  ownerId?: string;
  isPrivate?: boolean;
  assignedUserIds?: string[];
  title?: string;
  checklist?: Array<{ id?: string; text?: string; done?: boolean }>;
  updatedByUid?: string | null;
  updatedAt?: string;
}

export interface MinimalTaskDoc {
  householdId?: string;
  ownerId?: string;
  assigneeId?: string;
  sharedAssigneeIds?: string[];
  watcherUids?: string[];
  isPrivate?: boolean;
  title?: string;
  subtasks?: Array<{ id?: string; title?: string; done?: boolean }>;
  updatedByUid?: string | null;
  updatedAt?: string;
}

export function computeSharedNoteRecipients(
  note: MinimalNoteDoc,
  householdMemberUids: Set<string>
): string[] {
  if (note.isPrivate) return [];
  const actorUid = typeof note.updatedByUid === 'string' ? note.updatedByUid : '';
  if (!actorUid || !householdMemberUids.has(actorUid)) return [];

  const assigned = Array.isArray(note.assignedUserIds)
    ? note.assignedUserIds.filter((uid): uid is string => typeof uid === 'string' && uid.length > 0)
    : [];
  if (assigned.length === 0) return [];

  const participants = new Set<string>(assigned);
  if (typeof note.ownerId === 'string' && note.ownerId) {
    participants.add(note.ownerId);
  }
  if (participants.size < 2) return [];

  return Array.from(participants).filter(
    (uid) => uid !== actorUid && householdMemberUids.has(uid)
  );
}

export function computeSharedTaskRecipients(
  task: MinimalTaskDoc,
  householdMemberUids: Set<string>
): string[] {
  if (task.isPrivate) return [];
  const actorUid = typeof task.updatedByUid === 'string' ? task.updatedByUid : '';
  if (!actorUid || !householdMemberUids.has(actorUid)) return [];

  const participants = new Set<string>();
  if (typeof task.ownerId === 'string' && task.ownerId) participants.add(task.ownerId);
  if (typeof task.assigneeId === 'string' && task.assigneeId) participants.add(task.assigneeId);
  if (Array.isArray(task.sharedAssigneeIds)) {
    for (const uid of task.sharedAssigneeIds) {
      if (typeof uid === 'string' && uid) participants.add(uid);
    }
  }
  if (Array.isArray(task.watcherUids)) {
    for (const uid of task.watcherUids) {
      if (typeof uid === 'string' && uid) participants.add(uid);
    }
  }
  if (participants.size < 2) return [];

  return Array.from(participants).filter(
    (uid) => uid !== actorUid && householdMemberUids.has(uid)
  );
}

export function summarizeSharedUpdate(params: {
  kind: 'note' | 'task';
  editorName: string;
  title: string;
  beforeItems?: Array<{ id?: string; text?: string; title?: string }>;
  afterItems?: Array<{ id?: string; text?: string; title?: string }>;
}): { title: string; body: string; addedNewItem: boolean } {
  const beforeIds = new Set(
    (params.beforeItems || []).map((i) => i.id).filter((id): id is string => Boolean(id))
  );
  const addedItems = (params.afterItems || []).filter(
    (i) => i.id && !beforeIds.has(i.id)
  );
  const safeTitle = (params.title || (params.kind === 'note' ? 'Shared Note' : 'Shared Task')).trim();
  const notifTitle = params.kind === 'note' ? `Note Updated: ${safeTitle}` : `Task Updated: ${safeTitle}`;

  if (addedItems.length === 1) {
    const label = (addedItems[0].text || addedItems[0].title || '').trim();
    return {
      title: notifTitle,
      body: label
        ? `${params.editorName} added "${label}" to ${safeTitle}`
        : `${params.editorName} added an item to ${safeTitle}`,
      addedNewItem: true,
    };
  }
  if (addedItems.length > 1) {
    return {
      title: notifTitle,
      body: `${params.editorName} added ${addedItems.length} items to ${safeTitle}`,
      addedNewItem: true,
    };
  }
  return {
    title: notifTitle,
    body: `${params.editorName} updated ${safeTitle}`,
    addedNewItem: false,
  };
}

async function dispatchSharedUpdatePushes(params: {
  kind: 'note' | 'task';
  itemId: string;
  householdId: string;
  actorUid: string;
  recipientUids: string[];
  notifTitle: string;
  notifBody: string;
  cooldownMs: number;
}): Promise<void> {
  const db = admin.firestore();
  const nowMs = Date.now();

  for (const recipientUid of params.recipientUids) {
    try {
      const cooldownRef = db
        .collection('sharedUpdateNotifCooldowns')
        .doc(`${params.kind}_${params.itemId}_${recipientUid}`);

      const shouldSend = await db.runTransaction(async (tx) => {
        const snap = await tx.get(cooldownRef);
        const lastSentMs = snap.exists ? Number(snap.data()?.lastSentMs || 0) : 0;
        if (lastSentMs > 0 && nowMs - lastSentMs < params.cooldownMs) {
          return false;
        }
        tx.set(cooldownRef, {
          kind: params.kind,
          itemId: params.itemId,
          recipientUid,
          householdId: params.householdId,
          lastSentMs: nowMs,
          updatedAt: new Date(nowMs).toISOString(),
        });
        return true;
      });

      if (!shouldSend) continue;

      const userRef = db.collection('users').doc(recipientUid);
      const userSnap = await userRef.get();
      if (!userSnap.exists) continue;
      const userData = userSnap.data() || {};
      const tokens: string[] = Array.isArray(userData.fcmTokens) ? userData.fcmTokens : [];
      if (tokens.length === 0) continue;

      const batchResp = await admin.messaging().sendEachForMulticast({
        tokens,
        notification: {
          title: params.notifTitle,
          body: params.notifBody,
        },
        data: {
          type: 'shared_item_update',
          kind: params.kind,
          itemId: params.itemId,
          householdId: params.householdId,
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
    } catch (err) {
      console.error(
        `Failed dispatching shared ${params.kind} update push for ${params.itemId} -> ${recipientUid}:`,
        err
      );
    }
  }
}

export const onNoteWrittenSharedUpdate = onDocumentWritten('notes/{noteId}', async (event) => {
  const afterSnap = event.data?.after;
  const beforeSnap = event.data?.before;
  if (!afterSnap?.exists) return;

  const after = afterSnap.data() as MinimalNoteDoc;
  const before = beforeSnap?.exists ? (beforeSnap.data() as MinimalNoteDoc) : undefined;
  if (!after.householdId || !after.updatedByUid) return;
  if (before && before.updatedAt === after.updatedAt) return;

  const db = admin.firestore();
  const hhSnap = await db.collection('households').doc(after.householdId).get();
  if (!hhSnap.exists) return;
  const memberUids = new Set<string>(
    Array.isArray(hhSnap.data()?.memberUids) ? hhSnap.data()!.memberUids : []
  );

  const recipients = computeSharedNoteRecipients(after, memberUids);
  if (recipients.length === 0) return;

  const actorSnap = await db.collection('users').doc(after.updatedByUid).get();
  const editorName = (actorSnap.data()?.displayName as string | undefined) || 'A teammate';
  const summary = summarizeSharedUpdate({
    kind: 'note',
    editorName,
    title: after.title || 'Shared Note',
    beforeItems: before?.checklist,
    afterItems: after.checklist,
  });

  await dispatchSharedUpdatePushes({
    kind: 'note',
    itemId: event.params.noteId,
    householdId: after.householdId,
    actorUid: after.updatedByUid,
    recipientUids: recipients,
    notifTitle: summary.title,
    notifBody: summary.body,
    cooldownMs: summary.addedNewItem ? ITEM_ADDED_COOLDOWN_MS : DEFAULT_UPDATE_COOLDOWN_MS,
  });
});

export const onTaskWrittenSharedUpdate = onDocumentWritten('tasks/{taskId}', async (event) => {
  const afterSnap = event.data?.after;
  const beforeSnap = event.data?.before;
  if (!afterSnap?.exists) return;

  const after = afterSnap.data() as MinimalTaskDoc;
  const before = beforeSnap?.exists ? (beforeSnap.data() as MinimalTaskDoc) : undefined;
  if (!after.householdId || !after.updatedByUid) return;
  if (before && before.updatedAt === after.updatedAt) return;

  const db = admin.firestore();
  const hhSnap = await db.collection('households').doc(after.householdId).get();
  if (!hhSnap.exists) return;
  const memberUids = new Set<string>(
    Array.isArray(hhSnap.data()?.memberUids) ? hhSnap.data()!.memberUids : []
  );

  const recipients = computeSharedTaskRecipients(after, memberUids);
  if (recipients.length === 0) return;

  const actorSnap = await db.collection('users').doc(after.updatedByUid).get();
  const editorName = (actorSnap.data()?.displayName as string | undefined) || 'A teammate';
  const summary = summarizeSharedUpdate({
    kind: 'task',
    editorName,
    title: after.title || 'Shared Task',
    beforeItems: before?.subtasks,
    afterItems: after.subtasks,
  });

  await dispatchSharedUpdatePushes({
    kind: 'task',
    itemId: event.params.taskId,
    householdId: after.householdId,
    actorUid: after.updatedByUid,
    recipientUids: recipients,
    notifTitle: summary.title,
    notifBody: summary.body,
    cooldownMs: summary.addedNewItem ? ITEM_ADDED_COOLDOWN_MS : DEFAULT_UPDATE_COOLDOWN_MS,
  });
});
