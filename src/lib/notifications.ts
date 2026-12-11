import { getToken } from 'firebase/messaging';
import { getFirebaseMessaging } from './firebase';

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') return 'granted';
  return Notification.requestPermission();
}

export async function registerPushToken(): Promise<string | null> {
  const permission = await requestNotificationPermission();
  if (permission !== 'granted') return null;

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
  const messaging = await getFirebaseMessaging();
  if (!messaging || !vapidKey) return null;

  try {
    // Give the FCM worker its own scope so it never collides with the Workbox PWA worker at '/'
    const registration = await navigator.serviceWorker?.register('/firebase-messaging-sw.js', {
      scope: '/firebase-cloud-messaging-push-scope',
    });
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });
    return token || null;
  } catch (err) {
    console.warn('FCM token registration skipped:', err);
    return null;
  }
}

/**
 * N9: One-time migration for existing web push users whose FCM subscription was registered
 * on the root '/' scope before we moved FCM to '/firebase-cloud-messaging-push-scope'.
 * Captures & unsubscribes any legacy push subscription on '/', then registers a fresh token
 * under the dedicated push scope so stale tokens are pruned from users/{uid}.fcmTokens.
 */
export async function migrateLegacyPushSubscription(): Promise<{
  newToken: string | null;
  oldToken: string | null;
}> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted' ||
    !('serviceWorker' in navigator)
  ) {
    return { newToken: null, oldToken: null };
  }

  const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;
  const messaging = await getFirebaseMessaging();
  if (!messaging || !vapidKey) {
    return { newToken: null, oldToken: null };
  }

  let oldToken: string | null = null;
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    for (const reg of registrations) {
      if (reg.scope.includes('/firebase-cloud-messaging-push-scope')) continue;
      const existingSub = await reg.pushManager?.getSubscription().catch(() => null);
      if (existingSub) {
        try {
          oldToken = await getToken(messaging, {
            vapidKey,
            serviceWorkerRegistration: reg,
          });
        } catch {
          // Ignore if legacy token lookup fails; still unsubscribe below
        }
        await existingSub.unsubscribe().catch(() => undefined);
      }
      const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
      if (scriptUrl.includes('firebase-messaging-sw.js')) {
        await reg.unregister().catch(() => undefined);
      }
    }
  } catch (err) {
    console.warn('Legacy push subscription cleanup skipped:', err);
  }

  const newToken = await registerPushToken();
  return { newToken, oldToken };
}

export function showLocalBrowserNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    new Notification(title, {
      body,
      icon: '/icons/icon.svg',
    });
  }
}
