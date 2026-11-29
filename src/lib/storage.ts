import { ref, uploadString, getDownloadURL, deleteObject } from 'firebase/storage';
import { getFirebaseStorage, isFirebaseConfigured, getFirebaseAuth } from './firebase';
import { compressImageFile } from './phoneUtils';

export interface UploadedNoteImage {
  dataUrl: string;
  storagePath?: string;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Storage upload timed out')), ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Compresses an image file and uploads it to Firebase Storage when signed in.
 * Uses a fast timeout so Spark-plan projects (without Storage provisioned) fall
 * back immediately to a compact inline JPEG data URL instead of hanging.
 */
export async function uploadNoteImage(
  file: File,
  householdId: string,
  uid: string
): Promise<UploadedNoteImage> {
  const inlineDataUrl = await compressImageFile(file, 960, 0.72);
  const storage = getFirebaseStorage();
  const auth = getFirebaseAuth();

  if (isFirebaseConfigured && storage && auth?.currentUser) {
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `workspaces/${householdId}/notes/${uid}/${Date.now()}-${safeName}.jpg`;
      const storageRef = ref(storage, storagePath);
      await withTimeout(uploadString(storageRef, inlineDataUrl, 'data_url'), 3500);
      const downloadUrl = await withTimeout(getDownloadURL(storageRef), 3500);
      return { dataUrl: downloadUrl, storagePath };
    } catch {
      // Fast fallback to compressed inline data URL when Storage isn't enabled
      return { dataUrl: inlineDataUrl };
    }
  }

  return { dataUrl: inlineDataUrl };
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
