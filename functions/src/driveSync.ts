import * as crypto from 'crypto';
import * as admin from 'firebase-admin';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { GOOGLE_REVOKE_URL, GOOGLE_TOKEN_URL } from './calendarTypes';
import { getLocalDateTimeParts, getUserTimeZone } from './calendarMapping';
import { getRedirectUri, signState } from './calendarOAuth';
import {
  buildDriveSnapshotMarkdown,
  computeDriveDirtySchedule,
  computeNextLocalMidnightMs,
  DRIVE_DEBOUNCE_DELAY_MS,
  DRIVE_SNAPSHOT_FILENAME,
  shouldRevokeGoogleOAuthToken,
  type DriveCalendarEventDoc,
  type DriveDailyOverrideDoc,
  type DriveListDoc,
  type DriveNoteDoc,
  type DriveNoteListDoc,
  type DriveTagDoc,
  type DriveTaskDoc,
  type DriveUserDoc,
} from './driveSnapshot';

const GOOGLE_OAUTH_CLIENT_ID = defineSecret('GOOGLE_OAUTH_CLIENT_ID');
const GOOGLE_OAUTH_CLIENT_SECRET = defineSecret('GOOGLE_OAUTH_CLIENT_SECRET');

export const DRIVE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
];

const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_SYNC_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const DRIVE_SYNC_RATE_LIMIT_MAX_ATTEMPTS = 10;

export interface DriveSecretDoc {
  uid: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  fileId?: string | null;
  fileName?: string | null;
  webViewLink?: string | null;
  autoSyncEnabled: boolean;
  includeNotes: boolean;
  includePrivate: boolean;
  dirty?: boolean;
  firstDirtyAt?: number | null;
  lastDirtyAt?: number | null;
  nextSyncAt?: number | null;
  updatedAt: string;
}

export interface DriveSyncResult {
  fileId: string;
  fileName: string;
  webViewLink: string | null;
  lastSyncedAt: string;
  autoSyncEnabled: boolean;
  includeNotes: boolean;
  includePrivate: boolean;
}

async function refreshDriveAccessToken(
  db: admin.firestore.Firestore,
  uid: string,
  secretDoc: DriveSecretDoc,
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
      await db.collection('driveSecrets').doc(uid).delete().catch(() => undefined);
      await db
        .collection('users')
        .doc(uid)
        .set(
          {
            driveBackendConnected: false,
            driveSyncEnabled: false,
          },
          { merge: true }
        )
        .catch(() => undefined);
      throw new Error('DRIVE_TOKEN_REVOKED');
    }
    throw new Error(`Google Drive token refresh failed (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error('Google Drive token refresh did not return an access_token');
  }

  const expiresAt = Date.now() + (data.expires_in || 3500) * 1000;
  await db.collection('driveSecrets').doc(uid).set(
    {
      accessToken: data.access_token,
      expiresAt,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );

  return data.access_token;
}

async function upsertDriveSnapshotFile(params: {
  accessToken: string;
  existingFileId?: string | null;
  content: string;
}): Promise<{ fileId: string; fileName: string; webViewLink: string | null }> {
  const { accessToken, existingFileId, content } = params;

  if (existingFileId) {
    const patchRes = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id,name,webViewLink,trashed`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'text/plain; charset=UTF-8',
        },
        body: content,
      }
    );

    if (patchRes.ok) {
      const updated = (await patchRes.json()) as {
        id?: string;
        name?: string;
        webViewLink?: string;
        trashed?: boolean;
      };
      if (updated.id && updated.trashed !== true) {
        return {
          fileId: updated.id,
          fileName: updated.name || DRIVE_SNAPSHOT_FILENAME,
          webViewLink: updated.webViewLink || `https://drive.google.com/file/d/${updated.id}/view`,
        };
      }
    } else if (patchRes.status !== 404 && patchRes.status !== 403) {
      const errText = await patchRes.text().catch(() => '');
      throw new Error(`Google Drive update failed (${patchRes.status}): ${errText.slice(0, 180)}`);
    }
  }

  const boundary = `bw_drive_${crypto.randomBytes(12).toString('hex')}`;
  const metadata = JSON.stringify({
    name: DRIVE_SNAPSHOT_FILENAME,
    mimeType: 'text/plain',
    description:
      'Live read-only snapshot from Bandwidth Tasks for Gemini (@Google Drive). Secret/masked fields are redacted.',
  });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    content,
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const createRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,webViewLink`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Google Drive create failed (${createRes.status}): ${errText.slice(0, 180)}`);
  }

  const created = (await createRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  if (!created.id) {
    throw new Error('Google Drive create response did not include file id');
  }

  return {
    fileId: created.id,
    fileName: created.name || DRIVE_SNAPSHOT_FILENAME,
    webViewLink: created.webViewLink || `https://drive.google.com/file/d/${created.id}/view`,
  };
}

export async function syncUserGoogleDriveSnapshot(
  uid: string,
  clientId: string,
  clientSecret: string,
  overrideTimezone?: string,
  optionOverrides?: {
    includeNotes?: boolean;
    includePrivate?: boolean;
    autoSyncEnabled?: boolean;
  }
): Promise<DriveSyncResult> {
  const db = admin.firestore();
  const [userSnap, secretSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('driveSecrets').doc(uid).get(),
  ]);

  if (!userSnap.exists) {
    throw new Error('User profile not found');
  }
  if (!secretSnap.exists) {
    throw new Error('DRIVE_NOT_CONNECTED');
  }

  const user = (userSnap.data() || {}) as DriveUserDoc & Record<string, unknown>;
  const secretDoc = secretSnap.data() as DriveSecretDoc;
  if (!secretDoc.refreshToken && !secretDoc.accessToken) {
    throw new Error('DRIVE_NOT_CONNECTED');
  }

  const rawHouseholdId = typeof user.householdId === 'string' ? user.householdId.trim() : '';
  const hhSnap = rawHouseholdId ? await db.collection('households').doc(rawHouseholdId).get() : null;
  const hhData = hhSnap?.data() || {};
  const hhMembers: string[] = Array.isArray(hhData.memberUids) ? (hhData.memberUids as string[]) : [];
  if (!rawHouseholdId || !hhMembers.includes(uid)) {
    throw new Error('User is not an active member of their configured workspace');
  }

  const includeNotes =
    typeof optionOverrides?.includeNotes === 'boolean'
      ? optionOverrides.includeNotes
      : secretDoc.includeNotes !== false;
  const includePrivate =
    typeof optionOverrides?.includePrivate === 'boolean'
      ? optionOverrides.includePrivate
      : Boolean(secretDoc.includePrivate);
  const autoSyncEnabled =
    typeof optionOverrides?.autoSyncEnabled === 'boolean'
      ? optionOverrides.autoSyncEnabled
      : secretDoc.autoSyncEnabled !== false;

  const accessToken = await refreshDriveAccessToken(db, uid, secretDoc, clientId, clientSecret);
  const timeZone = overrideTimezone?.trim() || getUserTimeZone(user);
  const now = new Date();
  const nowIso = now.toISOString();
  const { dateStr: todayStr } = getLocalDateTimeParts(now, timeZone);

  const [tasksSnap, listsSnap, tagsSnap, calEventsSnap, overridesSnap, notesSnap, noteListsSnap] =
    await Promise.all([
      db.collection('tasks').where('householdId', '==', rawHouseholdId).get(),
      db.collection('lists').where('householdId', '==', rawHouseholdId).get(),
      db.collection('tags').where('householdId', '==', rawHouseholdId).get(),
      db.collection('calendarEvents').where('uid', '==', uid).get(),
      db.collection('dailyOverrides').where('uid', '==', uid).get(),
      includeNotes
        ? db.collection('notes').where('householdId', '==', rawHouseholdId).get()
        : Promise.resolve(null),
      includeNotes
        ? db.collection('noteLists').where('householdId', '==', rawHouseholdId).get()
        : Promise.resolve(null),
    ]);

  const tasks: DriveTaskDoc[] = tasksSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DriveTaskDoc, 'id'>),
  }));
  const lists: DriveListDoc[] = listsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DriveListDoc, 'id'>),
  }));
  const tags: DriveTagDoc[] = tagsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DriveTagDoc, 'id'>),
  }));
  const calendarEvents: DriveCalendarEventDoc[] = calEventsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DriveCalendarEventDoc, 'id'>),
  }));
  const dailyOverrides: DriveDailyOverrideDoc[] = overridesSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<DriveDailyOverrideDoc, 'id'>),
  }));
  const notes: DriveNoteDoc[] = notesSnap
    ? notesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DriveNoteDoc, 'id'>) }))
    : [];
  const noteLists: DriveNoteListDoc[] = noteListsSnap
    ? noteListsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DriveNoteListDoc, 'id'>) }))
    : [];

  const markdown = buildDriveSnapshotMarkdown({
    uid,
    user,
    householdName: typeof hhData.name === 'string' && hhData.name ? hhData.name : 'Personal Workspace',
    todayStr,
    nowIso,
    timeZone,
    tasks,
    lists,
    tags,
    notes,
    noteLists,
    calendarEvents,
    dailyOverrides,
    options: { includeNotes, includePrivate },
  });

  const uploaded = await upsertDriveSnapshotFile({
    accessToken,
    existingFileId: secretDoc.fileId,
    content: markdown,
  });

  const nextMidnightMs = autoSyncEnabled ? computeNextLocalMidnightMs(now, timeZone) : null;

  await db.collection('driveSecrets').doc(uid).set(
    {
      fileId: uploaded.fileId,
      fileName: uploaded.fileName,
      webViewLink: uploaded.webViewLink,
      includeNotes,
      includePrivate,
      autoSyncEnabled,
      dirty: false,
      firstDirtyAt: null,
      lastDirtyAt: null,
      nextSyncAt: nextMidnightMs,
      updatedAt: nowIso,
    },
    { merge: true }
  );

  await db.collection('users').doc(uid).set(
    {
      driveBackendConnected: true,
      driveSyncEnabled: true,
      driveAutoSyncEnabled: autoSyncEnabled,
      driveIncludeNotes: includeNotes,
      driveIncludePrivate: includePrivate,
      driveSnapshotFileName: uploaded.fileName,
      driveSnapshotWebViewLink: uploaded.webViewLink,
      lastDriveSyncAt: nowIso,
      driveSyncError: admin.firestore.FieldValue.delete(),
      ...(overrideTimezone?.trim() ? { timezone: overrideTimezone.trim() } : {}),
    },
    { merge: true }
  );

  return {
    fileId: uploaded.fileId,
    fileName: uploaded.fileName,
    webViewLink: uploaded.webViewLink,
    lastSyncedAt: nowIso,
    autoSyncEnabled,
    includeNotes,
    includePrivate,
  };
}

/**
 * Marks one or more candidate UIDs as needing a debounced Google Drive snapshot sync.
 * Only writes to `driveSecrets/{uid}` docs that exist, have tokens, have autoSyncEnabled !== false,
 * and (when `requireIncludeNotes` is true) have includeNotes !== false.
 */
export async function markDriveSnapshotDirtyForUids(
  db: admin.firestore.Firestore,
  candidateUids: string[],
  options?: { nowMs?: number; requireIncludeNotes?: boolean; requireIncludePrivate?: boolean }
): Promise<number> {
  const uniqueUids = Array.from(
    new Set(candidateUids.map((u) => String(u || '').trim()).filter(Boolean))
  );
  if (uniqueUids.length === 0) return 0;

  const nowMs = options?.nowMs ?? Date.now();
  const refs = uniqueUids.map((u) => db.collection('driveSecrets').doc(u));
  const snaps = await db.getAll(...refs);

  const batch = db.batch();
  let updatedCount = 0;

  for (const snap of snaps) {
    if (!snap.exists) continue;
    const data = snap.data() as Partial<DriveSecretDoc>;
    if (!data.refreshToken && !data.accessToken) continue;
    if (data.autoSyncEnabled === false) continue;
    if (options?.requireIncludeNotes && data.includeNotes === false) continue;
    if (options?.requireIncludePrivate && !data.includePrivate) continue;

    const schedule = computeDriveDirtySchedule({
      nowMs,
      existingDirty: Boolean(data.dirty),
      existingFirstDirtyAt: data.firstDirtyAt,
      existingLastDirtyAt: data.lastDirtyAt,
    });
    if (!schedule.shouldWrite) continue;

    batch.update(snap.ref, {
      dirty: true,
      firstDirtyAt: schedule.firstDirtyAt,
      lastDirtyAt: schedule.lastDirtyAt,
      nextSyncAt: schedule.nextSyncAt,
    });
    updatedCount += 1;
  }

  if (updatedCount > 0) {
    await batch.commit();
  }
  return updatedCount;
}

/**
 * 1. Start server-side Google Drive OAuth (drive.file non-sensitive scope).
 * Reuses the existing `/api/gcal-oauth-callback` redirect URI with `flow: 'drive'`.
 */
export const startGoogleDriveOAuth = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to connect Google Drive.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError(
        'failed-precondition',
        'Google OAuth secrets are not configured on the server yet.'
      );
    }

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : '';
    const rawBindHash =
      typeof request.data?.bindHash === 'string' ? request.data.bindHash.trim().toLowerCase() : '';
    const bindHash = /^[a-f0-9]{64}$/.test(rawBindHash) ? rawBindHash : '';
    const includeNotes =
      typeof request.data?.includeNotes === 'boolean' ? request.data.includeNotes : true;
    const includePrivate =
      typeof request.data?.includePrivate === 'boolean' ? request.data.includePrivate : false;
    const autoSyncEnabled =
      typeof request.data?.autoSyncEnabled === 'boolean' ? request.data.autoSyncEnabled : true;

    const nonce = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + 10 * 60 * 1000;

    await admin
      .firestore()
      .collection('oauthStates')
      .doc(nonce)
      .set({
        uid: request.auth.uid,
        flow: 'drive',
        tz,
        includeNotes,
        includePrivate,
        autoSyncEnabled,
        ...(bindHash ? { bindHash } : {}),
        createdAt: new Date().toISOString(),
        expiresAt,
      });

    const state = signState(
      {
        uid: request.auth.uid,
        flow: 'drive',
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
      scope: DRIVE_OAUTH_SCOPES.join(' '),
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
 * Helper invoked by `googleCalendarOAuthCallback` when `oauthStates/{nonce}.flow === 'drive'`.
 */
export async function completeGoogleDriveOAuthCallback(params: {
  uid: string;
  code: string;
  tz: string;
  requireEmailMatch: boolean;
  includeNotes: boolean;
  includePrivate: boolean;
  autoSyncEnabled: boolean;
  clientId: string;
  clientSecret: string;
  sendOAuthHtml: (status: number, title: string, message: string, success: boolean) => void;
}): Promise<void> {
  const {
    uid,
    code,
    tz,
    requireEmailMatch,
    includeNotes,
    includePrivate,
    autoSyncEnabled,
    clientId,
    clientSecret,
    sendOAuthHtml,
  } = params;
  const db = admin.firestore();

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
      console.error('Drive OAuth code exchange failed:', tokenResp.status, errText);
      sendOAuthHtml(
        400,
        'Connection Failed',
        'Could not exchange Google authorization code for Drive sync. Please try connecting again.',
        false
      );
      return;
    }

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };

    const secretRef = db.collection('driveSecrets').doc(uid);
    const existingSecret = await secretRef.get();
    const existingData = (existingSecret.data() || {}) as Partial<DriveSecretDoc>;
    const refreshToken = tokenData.refresh_token || existingData.refreshToken || '';

    if (!tokenData.access_token || !refreshToken) {
      sendOAuthHtml(
        400,
        'Missing Refresh Token',
        'Google did not return offline access. Please remove Bandwidth from your Google Account permissions and reconnect.',
        false
      );
      return;
    }

    if (requireEmailMatch) {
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
        const calSnap = await db.collection('calendarSecrets').doc(uid).get();
        const hasCalendarTokens = Boolean(
          calSnap.exists && (calSnap.data()?.refreshToken || calSnap.data()?.accessToken)
        );
        if (shouldRevokeGoogleOAuthToken(hasCalendarTokens)) {
          await fetch(
            `${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenData.refresh_token || tokenData.access_token)}`,
            { method: 'POST' }
          ).catch(() => undefined);
        }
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
    await secretRef.set(
      {
        uid,
        accessToken: tokenData.access_token,
        refreshToken,
        expiresAt: Date.now() + (tokenData.expires_in || 3500) * 1000,
        autoSyncEnabled,
        includeNotes,
        includePrivate,
        dirty: false,
        firstDirtyAt: null,
        lastDirtyAt: null,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    await db.collection('users').doc(uid).set(
      {
        driveSyncEnabled: true,
        driveBackendConnected: true,
        driveAutoSyncEnabled: autoSyncEnabled,
        driveIncludeNotes: includeNotes,
        driveIncludePrivate: includePrivate,
        ...(tz ? { timezone: tz } : {}),
      },
      { merge: true }
    );

    await syncUserGoogleDriveSnapshot(uid, clientId, clientSecret, tz || undefined, {
      includeNotes,
      includePrivate,
      autoSyncEnabled,
    });

    sendOAuthHtml(
      200,
      'Google Drive Connected!',
      'Your Bandwidth Snapshot.txt file has been created in Google Drive and is ready for Gemini (@Google Drive). You can return to Bandwidth now.',
      true
    );
  } catch (err) {
    console.error('Drive OAuth callback error:', err);
    sendOAuthHtml(
      500,
      'Sync Error',
      'Connected to Google Drive, but the initial snapshot upload failed. Return to Bandwidth and tap Sync Now.',
      false
    );
  }
}

async function assertDriveSyncRateLimit(
  db: admin.firestore.Firestore,
  uid: string
): Promise<void> {
  const rateRef = db.collection('driveSyncRateLimits').doc(uid);
  const nowMs = Date.now();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(rateRef);
    const rawAttempts: unknown[] = Array.isArray(snap.data()?.attempts)
      ? (snap.data()!.attempts as unknown[])
      : [];
    const recent = rawAttempts.filter(
      (ts): ts is number => typeof ts === 'number' && nowMs - ts < DRIVE_SYNC_RATE_LIMIT_WINDOW_MS
    );
    if (recent.length >= DRIVE_SYNC_RATE_LIMIT_MAX_ATTEMPTS) {
      throw new HttpsError(
        'resource-exhausted',
        'Too many manual Drive sync requests. Please wait a few minutes and try again.'
      );
    }
    tx.set(rateRef, { attempts: [...recent, nowMs], updatedAt: new Date(nowMs).toISOString() });
  });
}

/**
 * 2. On-Demand Google Drive Snapshot Sync (rate-limited per UID)
 */
export const syncGoogleDriveSnapshot = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in with Google first to sync to Google Drive.');
    }
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) {
      throw new HttpsError('failed-precondition', 'Google OAuth secrets are not configured.');
    }

    const uid = request.auth.uid;
    const db = admin.firestore();
    await assertDriveSyncRateLimit(db, uid);

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
    const includeNotes =
      typeof request.data?.includeNotes === 'boolean' ? request.data.includeNotes : undefined;
    const includePrivate =
      typeof request.data?.includePrivate === 'boolean' ? request.data.includePrivate : undefined;
    const autoSyncEnabled =
      typeof request.data?.autoSyncEnabled === 'boolean' ? request.data.autoSyncEnabled : undefined;

    try {
      const result = await syncUserGoogleDriveSnapshot(uid, clientId, clientSecret, tz, {
        includeNotes,
        includePrivate,
        autoSyncEnabled,
      });
      return { ok: true, ...result };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Drive sync failed';
      if (msg === 'DRIVE_NOT_CONNECTED' || msg === 'DRIVE_TOKEN_REVOKED') {
        throw new HttpsError('failed-precondition', 'DRIVE_NOT_CONNECTED');
      }
      throw new HttpsError('internal', msg);
    }
  }
);

/**
 * 3. Atomically update Google Drive sync preferences (and immediately re-sync if content filters changed)
 */
export const updateGoogleDriveSyncSettings = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in first.');
    }
    const uid = request.auth.uid;
    const db = admin.firestore();
    const secretRef = db.collection('driveSecrets').doc(uid);
    const [secretSnap, userSnap] = await Promise.all([
      secretRef.get(),
      db.collection('users').doc(uid).get(),
    ]);

    const tz = typeof request.data?.timezone === 'string' ? request.data.timezone.trim() : undefined;
    const existingSecret = secretSnap.exists ? (secretSnap.data() as Partial<DriveSecretDoc>) : null;
    const existingUser = userSnap.exists ? (userSnap.data() || {}) : {};

    const prevIncludeNotes =
      existingSecret?.includeNotes !== undefined
        ? existingSecret.includeNotes !== false
        : existingUser.driveIncludeNotes !== false;
    const prevIncludePrivate =
      existingSecret?.includePrivate !== undefined
        ? Boolean(existingSecret.includePrivate)
        : Boolean(existingUser.driveIncludePrivate);
    const prevAutoSync =
      existingSecret?.autoSyncEnabled !== undefined
        ? existingSecret.autoSyncEnabled !== false
        : existingUser.driveAutoSyncEnabled !== false;

    const includeNotes =
      typeof request.data?.includeNotes === 'boolean' ? request.data.includeNotes : prevIncludeNotes;
    const includePrivate =
      typeof request.data?.includePrivate === 'boolean'
        ? request.data.includePrivate
        : prevIncludePrivate;
    const autoSyncEnabled =
      typeof request.data?.autoSyncEnabled === 'boolean'
        ? request.data.autoSyncEnabled
        : prevAutoSync;

    const contentFiltersChanged =
      includeNotes !== prevIncludeNotes || includePrivate !== prevIncludePrivate;

    if (!existingSecret || (!existingSecret.refreshToken && !existingSecret.accessToken)) {
      await db.collection('users').doc(uid).set(
        {
          driveIncludeNotes: includeNotes,
          driveIncludePrivate: includePrivate,
          driveAutoSyncEnabled: autoSyncEnabled,
        },
        { merge: true }
      );
      return {
        ok: true,
        connected: false,
        includeNotes,
        includePrivate,
        autoSyncEnabled,
      };
    }

    if (contentFiltersChanged) {
      const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
      const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
      if (!clientId || !clientSecret) {
        throw new HttpsError('failed-precondition', 'Google OAuth secrets are not configured.');
      }
      await assertDriveSyncRateLimit(db, uid);
      try {
        const result = await syncUserGoogleDriveSnapshot(uid, clientId, clientSecret, tz, {
          includeNotes,
          includePrivate,
          autoSyncEnabled,
        });
        return { ok: true, connected: true, synced: true, ...result };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Drive sync failed';
        if (msg === 'DRIVE_NOT_CONNECTED' || msg === 'DRIVE_TOKEN_REVOKED') {
          throw new HttpsError('failed-precondition', 'DRIVE_NOT_CONNECTED');
        }
        throw new HttpsError('internal', msg);
      }
    }

    const timeZone = tz || getUserTimeZone(existingUser);
    const now = new Date();
    const nextSyncAt = autoSyncEnabled
      ? existingSecret.dirty
        ? now.getTime() + DRIVE_DEBOUNCE_DELAY_MS
        : computeNextLocalMidnightMs(now, timeZone)
      : null;

    await secretRef.set(
      {
        autoSyncEnabled,
        includeNotes,
        includePrivate,
        ...(autoSyncEnabled ? { nextSyncAt } : { nextSyncAt: null, dirty: false, firstDirtyAt: null }),
        updatedAt: now.toISOString(),
      },
      { merge: true }
    );
    await db.collection('users').doc(uid).set(
      {
        driveAutoSyncEnabled: autoSyncEnabled,
        driveIncludeNotes: includeNotes,
        driveIncludePrivate: includePrivate,
      },
      { merge: true }
    );

    return {
      ok: true,
      connected: true,
      synced: false,
      autoSyncEnabled,
      includeNotes,
      includePrivate,
      fileName: existingSecret.fileName || DRIVE_SNAPSHOT_FILENAME,
      webViewLink: existingSecret.webViewLink || null,
      lastSyncedAt: typeof existingUser.lastDriveSyncAt === 'string' ? existingUser.lastDriveSyncAt : null,
    };
  }
);

/**
 * 4. Disconnect Google Drive Sync (deletes driveSecrets/{uid}, revokes OAuth token ONLY if Calendar is not connected)
 */
export const disconnectGoogleDriveServer = onCall(
  { secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET] },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError('unauthenticated', 'Sign in first.');
    }
    const uid = request.auth.uid;
    const db = admin.firestore();
    const secretRef = db.collection('driveSecrets').doc(uid);
    const [secretSnap, calSnap] = await Promise.all([
      secretRef.get(),
      db.collection('calendarSecrets').doc(uid).get(),
    ]);

    if (secretSnap.exists) {
      const data = secretSnap.data() as Partial<DriveSecretDoc>;
      const hasCalendarTokens = Boolean(
        calSnap.exists && (calSnap.data()?.refreshToken || calSnap.data()?.accessToken)
      );
      const tokenToRevoke = data.refreshToken || data.accessToken;
      if (tokenToRevoke && shouldRevokeGoogleOAuthToken(hasCalendarTokens)) {
        await fetch(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(tokenToRevoke)}`, {
          method: 'POST',
        }).catch(() => undefined);
      }
      await secretRef.delete();
    }

    await db.collection('users').doc(uid).set(
      {
        driveSyncEnabled: false,
        driveBackendConnected: false,
        driveSnapshotFileName: admin.firestore.FieldValue.delete(),
        driveSnapshotWebViewLink: admin.firestore.FieldValue.delete(),
        driveSyncError: admin.firestore.FieldValue.delete(),
      },
      { merge: true }
    );

    return { ok: true };
  }
);

function isOnlyCalendarSyncMetadataChange(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined
): boolean {
  if (!before || !after) return false;
  const ignoredKeys = new Set([
    'googleCalendarEventId',
    'googleCalendarSyncedAt',
    'updatedAt',
    'updatedByUid',
  ]);
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of allKeys) {
    if (ignoredKeys.has(key)) continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      return false;
    }
  }
  return true;
}

/**
 * 5. Firestore trigger: mark affected Drive-connected users dirty on task create/update/delete
 */
export const onTaskWrittenDriveDirty = onDocumentWritten('tasks/{taskId}', async (event) => {
  const before = event.data?.before.exists
    ? (event.data.before.data() as Record<string, unknown>)
    : undefined;
  const after = event.data?.after.exists
    ? (event.data.after.data() as Record<string, unknown>)
    : undefined;
  if (!before && !after) return;
  if (isOnlyCalendarSyncMetadataChange(before, after)) return;

  const householdId = String(after?.householdId || before?.householdId || '').trim();
  const ownerId = String(after?.ownerId || before?.ownerId || '').trim();
  const isPrivateOnly =
    (before ? Boolean(before.isPrivate) : true) && (after ? Boolean(after.isPrivate) : true);

  const db = admin.firestore();
  let candidateUids: string[] = [];
  if (isPrivateOnly) {
    if (ownerId) candidateUids = [ownerId];
  } else if (householdId) {
    const hhSnap = await db.collection('households').doc(householdId).get();
    const members = hhSnap.exists ? hhSnap.data()?.memberUids : null;
    if (Array.isArray(members)) {
      candidateUids = members.map(String);
    }
  }
  if (candidateUids.length === 0) return;

  await markDriveSnapshotDirtyForUids(db, candidateUids, {
    requireIncludePrivate: isPrivateOnly,
  });
});

/**
 * 6. Firestore trigger: mark affected Drive-connected users dirty on note create/update/delete
 */
export const onNoteWrittenDriveDirty = onDocumentWritten('notes/{noteId}', async (event) => {
  const before = event.data?.before.exists
    ? (event.data.before.data() as Record<string, unknown>)
    : undefined;
  const after = event.data?.after.exists
    ? (event.data.after.data() as Record<string, unknown>)
    : undefined;
  if (!before && !after) return;

  const householdId = String(after?.householdId || before?.householdId || '').trim();
  const ownerId = String(after?.ownerId || before?.ownerId || '').trim();
  const isPrivateOnly =
    (before ? Boolean(before.isPrivate) : true) && (after ? Boolean(after.isPrivate) : true);

  const db = admin.firestore();
  let candidateUids: string[] = [];
  if (isPrivateOnly) {
    if (ownerId) candidateUids = [ownerId];
  } else if (householdId) {
    const hhSnap = await db.collection('households').doc(householdId).get();
    const members = hhSnap.exists ? hhSnap.data()?.memberUids : null;
    if (Array.isArray(members)) {
      candidateUids = members.map(String);
    }
  }
  if (candidateUids.length === 0) return;

  await markDriveSnapshotDirtyForUids(db, candidateUids, {
    requireIncludeNotes: true,
    requireIncludePrivate: isPrivateOnly,
  });
});

/**
 * 7. Scheduled sweeper (every 5 minutes): syncs only Drive-connected users whose `nextSyncAt <= nowMs`
 *    (zero extra reads when nobody has pending changes or reached local midnight).
 */
export const scheduledGoogleDriveSnapshotSync = onSchedule(
  {
    schedule: 'every 5 minutes',
    timeoutSeconds: 300,
    secrets: [GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET],
  },
  async () => {
    const clientId = GOOGLE_OAUTH_CLIENT_ID.value().trim();
    const clientSecret = GOOGLE_OAUTH_CLIENT_SECRET.value().trim();
    if (!clientId || !clientSecret) return;

    const db = admin.firestore();
    const nowMs = Date.now();
    const dueSnap = await db
      .collection('driveSecrets')
      .where('nextSyncAt', '<=', nowMs)
      .get();

    if (dueSnap.empty) return;

    for (const docSnap of dueSnap.docs) {
      const uid = docSnap.id;
      const data = docSnap.data() as Partial<DriveSecretDoc>;
      if (data.autoSyncEnabled === false) continue;
      if (!data.refreshToken && !data.accessToken) continue;

      try {
        await syncUserGoogleDriveSnapshot(uid, clientId, clientSecret);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Drive sync failed';
        console.error(`Scheduled Google Drive snapshot sync failed for user ${uid}:`, err);
        if (msg === 'DRIVE_TOKEN_REVOKED' || msg === 'DRIVE_NOT_CONNECTED') {
          continue;
        }
        // Back off 15 minutes on transient failure so it doesn't spin every 5 min
        await docSnap.ref
          .set(
            {
              nextSyncAt: Date.now() + DRIVE_DEBOUNCE_DELAY_MS,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);
        await db
          .collection('users')
          .doc(uid)
          .set({ driveSyncError: msg.slice(0, 180) }, { merge: true })
          .catch(() => undefined);
      }
    }
  }
);
