import { isAndroidSelfUpdateSupported, isNativeAndroid } from './androidBridge';

export interface AvailableUpdate {
  platform: 'android' | 'web';
  commitSha: string;
  summary: string;
  downloadUrl: string;
  changelogUrl: string;
  updatedAt?: string;
}

export interface GitHubReleasePayload {
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: Array<{ name?: string; browser_download_url?: string; updated_at?: string }>;
}

const RELEASE_API_URL =
  'https://api.github.com/repos/eehren6/bandwidth-tasks/releases/tags/android-latest';
const ALLOWED_APK_PREFIX =
  'https://github.com/eehren6/bandwidth-tasks/releases/download/';
export const FALLBACK_APK_URL =
  'https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk';
export const FALLBACK_CHANGELOG_URL =
  'https://github.com/eehren6/bandwidth-tasks/commits/main';

export function getCurrentBuildId(): string {
  return typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'local';
}

export function getCurrentBuildTime(): string {
  return typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '';
}

/**
 * Pure parser comparing a GitHub Release payload against the running build SHA/time.
 */
export function parseReleaseUpdate(
  data: GitHubReleasePayload,
  currentSha: string,
  buildTime: string
): AvailableUpdate | null {
  const body = data.body || '';
  const firstLine = body.split(/\r?\n/)[0] || '';
  const match = firstLine.match(/commit\s+([0-9a-f]{7,40}):\s*(.+)/i);
  const remoteSha = match?.[1]?.slice(0, 7) || '';
  const summary = match?.[2]?.trim() || 'New Android preview build available';
  const apkAsset = data.assets?.find((a) => a.name?.endsWith('.apk'));
  const rawUrl = apkAsset?.browser_download_url || '';
  const downloadUrl = rawUrl.startsWith(ALLOWED_APK_PREFIX) ? rawUrl : FALLBACK_APK_URL;
  const changelogUrl = data.html_url || FALLBACK_CHANGELOG_URL;
  const updatedAt = apkAsset?.updated_at || data.published_at || '';

  // Primary check: commit SHA mismatch
  if (remoteSha && currentSha && currentSha !== 'local') {
    if (remoteSha !== currentSha) {
      return {
        platform: 'android',
        commitSha: remoteSha,
        summary,
        downloadUrl,
        changelogUrl,
        updatedAt,
      };
    }
    return null;
  }

  // Fallback check (e.g. if current build was built locally): compare timestamps with a 3-min buffer
  if (updatedAt && buildTime) {
    const remoteMs = Date.parse(updatedAt);
    const localMs = Date.parse(buildTime);
    if (!Number.isNaN(remoteMs) && !Number.isNaN(localMs) && remoteMs > localMs + 180_000) {
      return {
        platform: 'android',
        commitSha: remoteSha || 'latest',
        summary,
        downloadUrl,
        changelogUrl,
        updatedAt,
      };
    }
  }

  return null;
}

/**
 * Checks GitHub's rolling `android-latest` pre-release for a newer APK build.
 */
export async function checkForAndroidUpdate(): Promise<AvailableUpdate | null> {
  if (!isNativeAndroid()) return null;
  if (!(await isAndroidSelfUpdateSupported())) return null;

  try {
    const resp = await fetch(RELEASE_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as GitHubReleasePayload;
    return parseReleaseUpdate(data, getCurrentBuildId(), getCurrentBuildTime());
  } catch {
    return null;
  }
}

export async function triggerWebServiceWorkerCheck(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return false;
    await reg.update();
    return Boolean(reg.waiting);
  } catch {
    return false;
  }
}
