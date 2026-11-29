/* Firebase Cloud Messaging background push handler (Android, Windows & Web PWA) */
importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.4.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: 'AIzaSyCE6iKLUOBPt5jPtvVymkJDd8K-MIP-QBA',
  authDomain: 'bandwidth-tasks-app.firebaseapp.com',
  projectId: 'bandwidth-tasks-app',
  storageBucket: 'bandwidth-tasks-app.firebasestorage.app',
  messagingSenderId: '769721903842',
  appId: '1:769721903842:web:c1ba81fd70e31d61d94cbb',
};

firebase.initializeApp(firebaseConfig);
const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload.notification?.title || 'Bandwidth Reminder';
  const options = {
    body: payload.notification?.body || 'You have an upcoming task.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: payload.data || {},
  };
  self.registration.showNotification(title, options);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) return client.focus();
      }
      if (clients.openWindow) return clients.openWindow('/');
    })
  );
});
