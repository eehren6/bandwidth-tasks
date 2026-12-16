import { ref, uploadBytes, uploadString, getDownloadURL, deleteObject } from 'firebase/storage';
import { NoteAttachment } from '../types/models';
import { openExternalUrl } from './androidBridge';
import { getFirebaseStorage, isFirebaseConfigured, getFirebaseAuth } from './firebase';
import { captureAppError } from './monitoring';
import { compressImageFile } from './phoneUtils';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_DEMO_INLINE_FILE_BYTES = 512 * 1024; // 512 KB for local preview mode

const BLOCKED_MIME_PATTERNS = [
  /^text\/html/i,
  /^application\/xhtml\+xml/i,
  /^image\/svg\+xml/i,
  /^(text|application)\/xml/i,
  /^text\/xsl/i,
  /^application\/xslt\+xml/i,
  /^(text|application)\/(x-)?(java|ecma)script/i,
  /^application\/x-msdownload/i,
  /^application\/x-(sh|csh|executable|dosexec)/i,
  /^application\/vnd\.microsoft\.portable-executable/i,
];

const BLOCKED_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.xml',
  '.xsl',
  '.xslt',
  '.js',
  '.mjs',
  '.cjs',
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.ps1',
  '.vbs',
  '.com',
  '.scr',
]);

export interface UploadedNoteImage {
  dataUrl: string;
  storagePath?: string;
}

export interface UploadedNoteAttachment {
  dataUrl: string;
  storagePath?: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'file';
}

export function validateAttachmentFile(file: {
  name: string;
  size: number;
  type: string;
}): { ok: true } | { ok: false; error: string } {
  if (file.size <= 0) {
    return { ok: false, error: 'Selected file is empty.' };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, error: 'File exceeds the 10 MB attachment limit.' };
  }
  const mime = (file.type || '').trim();
  if (mime && BLOCKED_MIME_PATTERNS.some((rx) => rx.test(mime))) {
    return { ok: false, error: 'Executable and HTML/SVG files cannot be attached for security.' };
  }
  const dotIdx = file.name.lastIndexOf('.');
  if (dotIdx >= 0) {
    const ext = file.name.slice(dotIdx).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
      return { ok: false, error: `Files ending in ${ext} cannot be attached for security.` };
    }
  }
  return { ok: true };
}

export function isImageAttachment(att: Pick<NoteAttachment, 'kind' | 'mimeType'>): boolean {
  if (att.kind === 'file') return false;
  if (att.kind === 'image') return true;
  return Boolean(att.mimeType && att.mimeType.startsWith('image/'));
}

export function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getFileIconName(mimeType?: string, fileName?: string): string {
  const mime = (mimeType || '').toLowerCase();
  const name = (fileName || '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'picture_as_pdf';
  if (
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv' ||
    /\.(xlsx?|csv|ods)$/.test(name)
  ) {
    return 'table_chart';
  }
  if (
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime === 'text/plain' ||
    mime === 'text/markdown' ||
    /\.(docx?|txt|md|rtf|odt)$/.test(name)
  ) {
    return 'description';
  }
  if (mime.includes('zip') || mime.includes('compressed') || /\.(zip|rar|7z|tar|gz)$/.test(name)) {
    return 'folder_zip';
  }
  if (mime.startsWith('audio/')) return 'audio_file';
  if (mime.startsWith('video/')) return 'video_file';
  if (mime.startsWith('image/')) return 'image';
  return 'attach_file';
}

/**
 * Returns a safe href for rendering in `<a href>` (only https:, http:, or non-active data: URLs).
 * Blocks `javascript:`, `vbscript:`, and active HTML/SVG/XML data URLs.
 */
export function getSafeAttachmentHref(url: string): string | null {
  const trimmed = (url || '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:/i.test(trimmed)) {
    const header = trimmed.slice(5, trimmed.indexOf(','));
    const mime = header.split(';')[0].trim();
    if (mime && BLOCKED_MIME_PATTERNS.some((rx) => rx.test(mime))) {
      return null;
    }
    return trimmed;
  }
  return null;
}

/**
 * Opens a note attachment safely on both Web and Capacitor Android.
 * - `http(s):` URLs open via `openExternalUrl` (native Android browser/viewer or new tab).
 * - Inline `data:` URLs (preview/demo mode) convert to a temporary Blob URL so modern
 *   browsers and WebViews don't block top-level `data:` navigation.
 */
export async function openNoteAttachment(
  att: Pick<NoteAttachment, 'dataUrl' | 'name' | 'mimeType'>
): Promise<boolean> {
  const safeUrl = getSafeAttachmentHref(att.dataUrl);
  if (!safeUrl) return false;

  if (/^https?:\/\//i.test(safeUrl)) {
    await openExternalUrl(safeUrl);
    return true;
  }

  // Convert safe inline data: URL to a Blob URL
  try {
    const commaIdx = safeUrl.indexOf(',');
    if (commaIdx === -1) return false;
    const meta = safeUrl.slice(5, commaIdx);
    const dataPart = safeUrl.slice(commaIdx + 1);
    const mime = meta.split(';')[0] || att.mimeType || 'application/octet-stream';
    const isBase64 = meta.includes(';base64');
    const binary = isBase64 ? atob(dataPart) : decodeURIComponent(dataPart);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    const blobUrl = URL.createObjectURL(blob);
    const opened = window.open(blobUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = att.name || 'attachment';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    return true;
  } catch {
    return false;
  }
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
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
  const inlineDataUrl = await compressImageFile(file, 900, 0.7);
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

/**
 * Uploads any safe file attachment (up to 10 MB) to Firebase Storage.
 * Raster images are compressed via `uploadNoteImage`; PDFs/documents/etc. are
 * uploaded raw via `uploadBytes` so they open cleanly in the browser or native viewer.
 */
export async function uploadNoteFile(
  file: File,
  householdId: string,
  uid: string
): Promise<UploadedNoteAttachment> {
  const validation = validateAttachmentFile(file);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  // Compress raster images through the existing image pipeline
  if (file.type && /^image\/(jpeg|png|webp|gif)$/i.test(file.type)) {
    const uploaded = await uploadNoteImage(file, householdId, uid);
    return {
      dataUrl: uploaded.dataUrl,
      storagePath: uploaded.storagePath,
      mimeType: 'image/jpeg',
      sizeBytes: file.size,
      kind: 'image',
    };
  }

  const storage = getFirebaseStorage();
  const auth = getFirebaseAuth();
  const contentType = file.type || 'application/octet-stream';

  if (isFirebaseConfigured && storage && auth?.currentUser) {
    const safeName = (file.name || 'attachment').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `workspaces/${householdId}/notes/${uid}/${Date.now()}-${safeName}`;
    const storageRef = ref(storage, storagePath);
    try {
      // Materialize file bytes into a Uint8Array first so Android WebView content://
      // File handles upload reliably instead of failing XHR.send(File).
      const buffer = await withTimeout(file.arrayBuffer(), 15000);
      const bytes = new Uint8Array(buffer);
      await withTimeout(uploadBytes(storageRef, bytes, { contentType }), 30000);
      const downloadUrl = await withTimeout(getDownloadURL(storageRef), 10000);
      return {
        dataUrl: downloadUrl,
        storagePath,
        mimeType: contentType,
        sizeBytes: file.size,
        kind: 'file',
      };
    } catch (err) {
      captureAppError(err, {
        area: 'storage.uploadNoteFile',
        mimeType: contentType,
        sizeBytes: file.size,
      });
      const code =
        err && typeof err === 'object' && 'code' in err && typeof err.code === 'string'
          ? err.code
          : err instanceof Error
          ? err.message
          : '';
      throw new Error(
        code
          ? `Could not upload file (${code}). Check your connection and try again.`
          : 'Could not upload file to cloud storage. Check your connection and try again.',
        { cause: err }
      );
    }
  }

  // Preview / demo mode fallback for small files
  if (file.size <= MAX_DEMO_INLINE_FILE_BYTES) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl,
      mimeType: contentType,
      sizeBytes: file.size,
      kind: 'file',
    };
  }

  throw new Error('Sign in with Google to attach files larger than 512 KB.');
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

export const deleteAttachmentFromStorage = deleteNoteImageFromStorage;
