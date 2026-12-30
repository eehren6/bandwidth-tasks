import { Capacitor, registerPlugin, PluginListenerHandle } from '@capacitor/core';
import { NoteAttachment } from '../types/models';
import { DEFAULT_VOICE_SAVE_MODE, normalizeVoiceSaveMode, VoiceSaveMode } from './voiceTask';

export interface WidgetTaskItem {
  title: string;
  bandwidth: number;
  completed: boolean;
}

export interface WidgetNoteItem {
  id: string;
  title: string;
  color?: string | null;
}

export interface SyncWidgetPayload {
  metricLabel?: string;
  widgetTitle?: string;
  widgetListId?: string;
  usedPercent?: number;
  capacityPercent?: number;
  alphaPercent?: number;
  darkMode?: boolean;
  tasks?: WidgetTaskItem[];
  notes?: WidgetNoteItem[];
}

export interface NativeAndroidSettings {
  isAndroid: boolean;
  widgetAlpha: number;
  quickAddNotificationEnabled: boolean;
  voiceLauncherEnabled: boolean;
  voiceSaveMode: VoiceSaveMode;
  selfUpdateSupported: boolean;
}

export interface AndroidSharePayload {
  title: string;
  text: string;
  images: string[];
}

export interface AndroidVoicePayload {
  transcript: string;
  launchedExternally: boolean;
  saveMode: VoiceSaveMode;
}

interface BandwidthBridgePlugin {
  syncWidgetData(payload: SyncWidgetPayload): Promise<{ ok: boolean }>;
  clearNativeState(): Promise<{ ok: boolean }>;
  setQuickAddNotification(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setVoiceLauncherEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setVoiceSaveMode(options: { mode: VoiceSaveMode }): Promise<{ mode: VoiceSaveMode }>;
  pinVoiceShortcut(): Promise<{ ok: boolean }>;
  startVoiceCapture(): Promise<{ ok: boolean }>;
  completeVoiceAutoSave(options: { message: string; closeApp: boolean }): Promise<{ ok: boolean }>;
  syncMorningBriefing(options: {
    enabled: boolean;
    time: string;
    title: string;
    body: string;
    requestPermission?: boolean;
  }): Promise<{ ok: boolean }>;
  showNotification(options: { title: string; body: string }): Promise<{ ok: boolean }>;
  downloadAndInstallUpdate(options: {
    url: string;
  }): Promise<{ ok: boolean; needsPermission?: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ ok: boolean }>;
  shareText(options: { title: string; text: string }): Promise<{ ok: boolean }>;
  shareCsvFile(options: { filename: string; content: string }): Promise<{ ok: boolean }>;
  getNativeSettings(): Promise<NativeAndroidSettings>;
  consumeQuickAction(): Promise<{ action: string | null }>;
  consumeSharePayload(): Promise<{
    hasShare: boolean;
    title?: string;
    text?: string;
    images?: string[];
  }>;
  consumeVoicePayload(): Promise<{
    hasVoice: boolean;
    transcript?: string;
    launchedExternally?: boolean;
    saveMode?: string;
  }>;
  addListener(
    eventName: 'quickAction',
    listenerFunc: (data: { action: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'shareReceived',
    listenerFunc: (data: { title?: string; text?: string; images?: string[] }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'voiceTranscript',
    listenerFunc: (data: {
      transcript?: string;
      launchedExternally?: boolean;
      saveMode?: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

const BandwidthBridge = registerPlugin<BandwidthBridgePlugin>('BandwidthBridge');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function syncAndroidWidget(payload: SyncWidgetPayload): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BandwidthBridge.syncWidgetData(payload);
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function clearAndroidNativeState(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BandwidthBridge.clearNativeState();
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function setAndroidQuickAddNotification(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const res = await BandwidthBridge.setQuickAddNotification({ enabled });
  return Boolean(res.enabled);
}

export async function setAndroidVoiceLauncherEnabled(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const res = await BandwidthBridge.setVoiceLauncherEnabled({ enabled });
  return Boolean(res.enabled);
}

export async function setAndroidVoiceSaveMode(mode: VoiceSaveMode): Promise<VoiceSaveMode> {
  const normalized = normalizeVoiceSaveMode(mode);
  if (!isNativeAndroid()) return normalized;
  try {
    const res = await BandwidthBridge.setVoiceSaveMode({ mode: normalized });
    return normalizeVoiceSaveMode(res?.mode);
  } catch {
    return normalized;
  }
}

export async function pinAndroidVoiceShortcut(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await BandwidthBridge.pinVoiceShortcut();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function startAndroidVoiceCapture(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await BandwidthBridge.startVoiceCapture();
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function completeAndroidVoiceAutoSave(
  message: string,
  closeApp: boolean
): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BandwidthBridge.completeVoiceAutoSave({ message, closeApp });
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function syncAndroidMorningBriefing(options: {
  enabled: boolean;
  time: string;
  title: string;
  body: string;
  requestPermission?: boolean;
}): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BandwidthBridge.syncMorningBriefing(options);
  } catch {
    // Ignore if plugin unavailable
  }
}

export async function showAndroidNotification(title: string, body: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await BandwidthBridge.showNotification({ title, body });
  } catch {
    // Ignore if notifications permission not granted or plugin unavailable
  }
}

export async function downloadAndInstallAndroidUpdate(
  url: string
): Promise<{ ok: boolean; needsPermission?: boolean }> {
  if (!isNativeAndroid()) return { ok: false };
  return await BandwidthBridge.downloadAndInstallUpdate({ url });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  if (isNativeAndroid()) {
    try {
      await BandwidthBridge.openExternalUrl({ url });
      return;
    } catch {
      // Fallback below
    }
  }
  if (/^(tel|mailto):/i.test(url)) {
    window.location.href = url;
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function shareTextOut(options: {
  title: string;
  text: string;
}): Promise<'native' | 'web' | 'clipboard' | 'cancelled' | 'failed'> {
  const title = options.title.trim() || 'Bandwidth';
  const text = options.text.trim();
  if (!text) return 'failed';

  if (isNativeAndroid()) {
    try {
      await BandwidthBridge.shareText({ title, text });
      return 'native';
    } catch {
      // Fall through to Web Share / clipboard fallback
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return 'web';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'clipboard';
    } catch {
      return 'failed';
    }
  }

  return 'failed';
}

export async function shareAndroidCsvFile(filename: string, content: string): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await BandwidthBridge.shareCsvFile({ filename, content });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

export async function getAndroidNativeSettings(): Promise<NativeAndroidSettings> {
  if (!isNativeAndroid()) {
    return {
      isAndroid: false,
      widgetAlpha: 88,
      quickAddNotificationEnabled: false,
      voiceLauncherEnabled: false,
      voiceSaveMode: DEFAULT_VOICE_SAVE_MODE,
      selfUpdateSupported: false,
    };
  }
  try {
    const res = await BandwidthBridge.getNativeSettings();
    return {
      isAndroid: Boolean(res?.isAndroid),
      widgetAlpha: typeof res?.widgetAlpha === 'number' ? res.widgetAlpha : 88,
      quickAddNotificationEnabled: Boolean(res?.quickAddNotificationEnabled),
      voiceLauncherEnabled: Boolean(res?.voiceLauncherEnabled),
      voiceSaveMode: normalizeVoiceSaveMode(res?.voiceSaveMode),
      selfUpdateSupported: Boolean(res?.selfUpdateSupported),
    };
  } catch {
    return {
      isAndroid: true,
      widgetAlpha: 88,
      quickAddNotificationEnabled: false,
      voiceLauncherEnabled: false,
      voiceSaveMode: DEFAULT_VOICE_SAVE_MODE,
      selfUpdateSupported: false,
    };
  }
}

export async function isAndroidSelfUpdateSupported(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const settings = await getAndroidNativeSettings();
  return settings.selfUpdateSupported;
}

export async function consumeAndroidQuickAction(): Promise<string | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await BandwidthBridge.consumeQuickAction();
    return res.action || null;
  } catch {
    return null;
  }
}

export async function listenAndroidQuickActions(
  handler: (action: string) => void
): Promise<(() => void) | null> {
  if (!isNativeAndroid()) return null;
  try {
    const handle = await BandwidthBridge.addListener('quickAction', (data) => {
      if (data?.action) handler(data.action);
    });
    return () => {
      handle.remove();
    };
  } catch {
    return null;
  }
}

export async function consumeAndroidSharePayload(): Promise<AndroidSharePayload | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await BandwidthBridge.consumeSharePayload();
    if (!res?.hasShare) return null;
    return {
      title: res.title || '',
      text: res.text || '',
      images: Array.isArray(res.images) ? res.images.filter((s) => typeof s === 'string' && s.length > 0) : [],
    };
  } catch {
    return null;
  }
}

export async function listenAndroidSharePayloads(
  handler: (payload: AndroidSharePayload) => void
): Promise<(() => void) | null> {
  if (!isNativeAndroid()) return null;
  try {
    const handle = await BandwidthBridge.addListener('shareReceived', (data) => {
      const title = data?.title || '';
      const text = data?.text || '';
      const images = Array.isArray(data?.images)
        ? data.images.filter((s) => typeof s === 'string' && s.length > 0)
        : [];
      if (title || text || images.length > 0) {
        handler({ title, text, images });
      }
    });
    return () => {
      handle.remove();
    };
  } catch {
    return null;
  }
}

export async function consumeAndroidVoicePayload(): Promise<AndroidVoicePayload | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await BandwidthBridge.consumeVoicePayload();
    if (!res?.hasVoice || !res.transcript) return null;
    return {
      transcript: res.transcript,
      launchedExternally: res.launchedExternally !== false,
      saveMode: normalizeVoiceSaveMode(res.saveMode),
    };
  } catch {
    return null;
  }
}

export async function listenAndroidVoicePayloads(
  handler: (payload: AndroidVoicePayload) => void
): Promise<(() => void) | null> {
  if (!isNativeAndroid()) return null;
  try {
    const handle = await BandwidthBridge.addListener('voiceTranscript', (data) => {
      const transcript = (data?.transcript || '').trim();
      if (!transcript) return;
      handler({
        transcript,
        launchedExternally: data?.launchedExternally !== false,
        saveMode: normalizeVoiceSaveMode(data?.saveMode),
      });
    });
    return () => {
      handle.remove();
    };
  } catch {
    return null;
  }
}

/**
 * Pure helper converting incoming Android ACTION_SEND or Web Share Target fields
 * into a clean TaskEditorDialog prefill (title, notes, and image attachments).
 */
export function parseSharedContentToPrefill(input: {
  title?: string;
  text?: string;
  url?: string;
  images?: string[];
  nowIso?: string;
}): {
  title: string;
  notes: string;
  attachments: NoteAttachment[];
} {
  const rawTitle = (input.title || '').trim();
  const rawText = (input.text || '').trim();
  const rawUrl = (input.url || '').trim();
  const imageDataUrls = Array.isArray(input.images) ? input.images : [];
  const addedAt = input.nowIso || new Date().toISOString();

  const attachments: NoteAttachment[] = imageDataUrls.map((dataUrl, idx) => ({
    id: `att-share-${Date.now().toString(36)}-${idx}`,
    name: `Shared image ${idx + 1}.jpg`,
    mimeType: 'image/jpeg',
    dataUrl,
    addedAt,
  }));

  let derivedTitle = rawTitle;
  let derivedNotes = [rawText, rawUrl].filter(Boolean).join('\n');

  if (!derivedTitle && rawText) {
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const firstLine = lines[0] || '';
    if (/^https?:\/\//i.test(firstLine) && lines.length === 1) {
      try {
        const parsed = new URL(firstLine);
        const host = parsed.hostname.replace(/^www\./i, '');
        derivedTitle = `Check ${host}`;
      } catch {
        derivedTitle = firstLine.slice(0, 90);
      }
      derivedNotes = firstLine;
    } else {
      derivedTitle = firstLine.slice(0, 90);
      derivedNotes = lines.length > 1 ? rawText : firstLine.length > 90 ? rawText : '';
      if (rawUrl) {
        derivedNotes = [derivedNotes, rawUrl].filter(Boolean).join('\n');
      }
    }
  } else if (!derivedTitle && rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      derivedTitle = `Check ${parsed.hostname.replace(/^www\./i, '')}`;
    } catch {
      derivedTitle = rawUrl.slice(0, 90);
    }
    derivedNotes = rawUrl;
  }

  if (!derivedTitle && attachments.length > 0) {
    derivedTitle = attachments.length === 1 ? 'Shared screenshot / image' : `Shared ${attachments.length} images`;
  }

  return {
    title: derivedTitle,
    notes: derivedNotes,
    attachments,
  };
}
