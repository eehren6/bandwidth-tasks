import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore';
import { getFirebaseDb } from '../lib/firebase';
import { captureAppError } from '../lib/monitoring';
import { stripUndefined } from './storeHelpers';

export interface FirestoreRepoCallbacks {
  onErrorToast?: (message: string) => void;
}

/**
 * Promise-returning Firestore persistence helpers (P4 foundation).
 * Every write strips `undefined` (preserving FieldValue sentinels), reports errors
 * to Sentry via `captureAppError`, and resolves to `true` on success / `false` on error.
 */
export async function writeFirestoreDoc(
  colName: string,
  docId: string,
  data: unknown,
  callbacks?: FirestoreRepoCallbacks
): Promise<boolean> {
  const db = getFirebaseDb();
  if (!db) return false;
  const cleanData = stripUndefined(data as Record<string, unknown>);
  try {
    await setDoc(doc(db, colName, docId), cleanData, { merge: true });
    return true;
  } catch (err) {
    console.error(`Firestore sync failed (${colName}/${docId}):`, err);
    captureAppError(err, { area: 'firestore_syncDoc', colName });
    callbacks?.onErrorToast?.(`Sync error saving to ${colName} — check connection/permissions`);
    return false;
  }
}

export async function patchFirestoreDoc(
  colName: string,
  docId: string,
  patch: Record<string, unknown>,
  callbacks?: FirestoreRepoCallbacks
): Promise<boolean> {
  const db = getFirebaseDb();
  if (!db) return false;
  const cleanPatch = stripUndefined(patch);
  if (Object.keys(cleanPatch).length === 0) return true;
  try {
    await updateDoc(doc(db, colName, docId), cleanPatch);
    return true;
  } catch (err) {
    console.error(`Firestore patch failed (${colName}/${docId}):`, err);
    captureAppError(err, { area: 'firestore_patchDoc', colName });
    callbacks?.onErrorToast?.(`Sync error saving to ${colName} — check connection/permissions`);
    return false;
  }
}

export async function deleteFirestoreDoc(
  colName: string,
  docId: string
): Promise<boolean> {
  const db = getFirebaseDb();
  if (!db) return false;
  try {
    await deleteDoc(doc(db, colName, docId));
    return true;
  } catch (err) {
    console.error(`Firestore delete failed (${colName}/${docId}):`, err);
    captureAppError(err, { area: 'firestore_removeDoc', colName });
    return false;
  }
}
