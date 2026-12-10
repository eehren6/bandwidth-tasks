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

export function showLocalBrowserNotification(title: string, body: string): void {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    new Notification(title, {
      body,
      icon: '/icons/icon.svg',
    });
  }
}
