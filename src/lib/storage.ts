import { ref, uploadString, getDownloadURL, deleteObject } from 'firebase/storage';
import { getFirebaseStorage, isFirebaseConfigured, getFirebaseAuth } from './firebase';
import { compressImageFile } from './phoneUtils';

export interface UploadedNoteImage {
  dataUrl: string;
  storagePath?: string;
}

/**
 * Compresses an image file and uploads it to Firebase Storage when signed in
 * (avoiding Firestore's 1 MB document limit). Falls back cleanly to a compressed
 * inline data URL in local Preview Mode.
 */
export async function uploadNoteImage(
  file: File,
  householdId: string,
  uid: string
): Promise<UploadedNoteImage> {
  const compressedDataUrl = await compressImageFile(file, 1400, 0.82);
  const storage = getFirebaseStorage();
  const auth = getFirebaseAuth();

  if (isFirebaseConfigured && storage && auth?.currentUser) {
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `workspaces/${householdId}/notes/${uid}/${Date.now()}-${safeName}.jpg`;
      const storageRef = ref(storage, storagePath);
      await uploadString(storageRef, compressedDataUrl, 'data_url');
      const downloadUrl = await getDownloadURL(storageRef);
      return { dataUrl: downloadUrl, storagePath };
    } catch {
      // Fallback to compressed inline data URL if Storage isn't provisioned yet (e.g. Spark plan)
      return { dataUrl: compressedDataUrl };
    }
  }

  return { dataUrl: compressedDataUrl };
}

export async function deleteNoteImageFromStorage(storagePath?: string): Promise<void> {
  if (!storagePath || !isFirebaseConfigured) return;
  const storage = getFirebaseStorage();
  if (!storage) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Ignore if already deleted or offline
  }
}
