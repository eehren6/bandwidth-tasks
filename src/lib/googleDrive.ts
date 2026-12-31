import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from './firebase';

export interface DriveSyncOptionsPatch {
  includeNotes?: boolean;
  includePrivate?: boolean;
  autoSyncEnabled?: boolean;
}

export interface ServerDriveSyncResult {
  ok: boolean;
  connected?: boolean;
  synced?: boolean;
  fileId?: string;
  fileName?: string;
  webViewLink?: string | null;
  lastSyncedAt?: string | null;
  autoSyncEnabled?: boolean;
  includeNotes?: boolean;
  includePrivate?: boolean;
}

export async function startServerGoogleDriveOAuth(params: {
  timezone?: string;
  bindHash?: string;
  includeNotes?: boolean;
  includePrivate?: boolean;
  autoSyncEnabled?: boolean;
}): Promise<string> {
  const fns = getFirebaseFunctions();
  if (!fns) {
    throw new Error('Firebase Functions is unavailable');
  }
  const fn = httpsCallable<typeof params, { authUrl: string }>(fns, 'startGoogleDriveOAuth');
  const res = await fn(params);
  if (!res.data?.authUrl) {
    throw new Error('Server did not return a Google Drive OAuth URL');
  }
  return res.data.authUrl;
}

export async function syncServerGoogleDriveSnapshot(params: {
  timezone?: string;
  includeNotes?: boolean;
  includePrivate?: boolean;
  autoSyncEnabled?: boolean;
}): Promise<ServerDriveSyncResult> {
  const fns = getFirebaseFunctions();
  if (!fns) {
    throw new Error('Firebase Functions is unavailable');
  }
  const fn = httpsCallable<typeof params, ServerDriveSyncResult>(fns, 'syncGoogleDriveSnapshot');
  const res = await fn(params);
  return res.data;
}

export async function updateServerGoogleDriveSyncSettings(params: {
  timezone?: string;
  includeNotes?: boolean;
  includePrivate?: boolean;
  autoSyncEnabled?: boolean;
}): Promise<ServerDriveSyncResult> {
  const fns = getFirebaseFunctions();
  if (!fns) {
    throw new Error('Firebase Functions is unavailable');
  }
  const fn = httpsCallable<typeof params, ServerDriveSyncResult>(
    fns,
    'updateGoogleDriveSyncSettings'
  );
  const res = await fn(params);
  return res.data;
}

export async function disconnectServerGoogleDrive(): Promise<void> {
  const fns = getFirebaseFunctions();
  if (!fns) return;
  const fn = httpsCallable<Record<string, never>, { ok: boolean }>(
    fns,
    'disconnectGoogleDriveServer'
  );
  await fn({});
}
