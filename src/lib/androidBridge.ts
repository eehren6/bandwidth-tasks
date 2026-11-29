import { Capacitor, registerPlugin, PluginListenerHandle } from '@capacitor/core';

export interface WidgetTaskItem {
  title: string;
  bandwidth: number;
  completed: boolean;
}

export interface SyncWidgetPayload {
  metricLabel?: string;
  usedPercent?: number;
  capacityPercent?: number;
  alphaPercent?: number;
  darkMode?: boolean;
  tasks?: WidgetTaskItem[];
}

export interface NativeAndroidSettings {
  isAndroid: boolean;
  widgetAlpha: number;
  quickAddNotificationEnabled: boolean;
}

interface BandwidthBridgePlugin {
  syncWidgetData(payload: SyncWidgetPayload): Promise<{ ok: boolean }>;
  setQuickAddNotification(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  showNotification(options: { title: string; body: string }): Promise<{ ok: boolean }>;
  downloadAndInstallUpdate(options: {
    url: string;
  }): Promise<{ ok: boolean; needsPermission?: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ ok: boolean }>;
  getNativeSettings(): Promise<NativeAndroidSettings>;
  consumeQuickAction(): Promise<{ action: string | null }>;
  addListener(
    eventName: 'quickAction',
    listenerFunc: (data: { action: string }) => void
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

export async function setAndroidQuickAddNotification(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  const res = await BandwidthBridge.setQuickAddNotification({ enabled });
  return Boolean(res.enabled);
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
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function getAndroidNativeSettings(): Promise<NativeAndroidSettings> {
  if (!isNativeAndroid()) {
    return { isAndroid: false, widgetAlpha: 88, quickAddNotificationEnabled: false };
  }
  try {
    return await BandwidthBridge.getNativeSettings();
  } catch {
    return { isAndroid: true, widgetAlpha: 88, quickAddNotificationEnabled: false };
  }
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
