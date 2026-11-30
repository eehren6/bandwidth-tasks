import { describe, expect, it } from 'vitest';
import { FALLBACK_APK_URL, parseReleaseUpdate } from './updater';

describe('parseReleaseUpdate', () => {
  const sampleRelease = {
    body: 'Auto-built from commit 20d0861: Phase 1 security and correctness fixes\n\n### Recent Changes\n- Fix rules',
    html_url: 'https://github.com/eehren6/bandwidth-tasks/releases/tag/android-latest',
    published_at: '2026-11-30T14:00:00Z',
    assets: [
      {
        name: 'bandwidth-latest-debug.apk',
        browser_download_url:
          'https://github.com/eehren6/bandwidth-tasks/releases/download/android-latest/bandwidth-latest-debug.apk',
        updated_at: '2026-11-30T14:01:00Z',
      },
    ],
  };

  it('detects an update when remote 7-char SHA differs from current build SHA', () => {
    const res = parseReleaseUpdate(sampleRelease, '37fe4e9', '2026-11-29T18:00:00Z');
    expect(res).not.toBeNull();
    expect(res?.commitSha).toBe('20d0861');
    expect(res?.summary).toBe('Phase 1 security and correctness fixes');
    expect(res?.downloadUrl).toBe(FALLBACK_APK_URL);
  });

  it('returns null when running the exact same commit SHA', () => {
    const res = parseReleaseUpdate(sampleRelease, '20d0861', '2026-11-29T18:00:00Z');
    expect(res).toBeNull();
  });

  it('falls back to safe FALLBACK_APK_URL if release asset points to an untrusted domain', () => {
    const tampered = {
      ...sampleRelease,
      assets: [
        {
          name: 'evil.apk',
          browser_download_url: 'https://evil.example.com/evil.apk',
          updated_at: '2026-11-30T14:01:00Z',
        },
      ],
    };
    const res = parseReleaseUpdate(tampered, '37fe4e9', '2026-11-29T18:00:00Z');
    expect(res?.downloadUrl).toBe(FALLBACK_APK_URL);
  });

  it('uses 3-minute timestamp buffer when current build is local', () => {
    // Only 1 minute newer -> within 3-minute buffer, returns null
    expect(parseReleaseUpdate(sampleRelease, 'local', '2026-11-30T14:00:00Z')).toBeNull();
    // 10 minutes newer -> triggers update
    const newer = parseReleaseUpdate(sampleRelease, 'local', '2026-11-30T13:50:00Z');
    expect(newer?.commitSha).toBe('20d0861');
  });
});
