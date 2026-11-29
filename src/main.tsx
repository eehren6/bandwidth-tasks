import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isNativeAndroid } from './lib/androidBridge';
import './index.css';

// Capacitor Android bundles all web assets locally inside the APK.
// Unregister any PWA Service Worker inside Android WebView so newly installed
// APK updates are never shadowed by a stale Service Worker cache.
if (isNativeAndroid() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then(async (regs) => {
      if (regs.length === 0) return;
      const hadController = Boolean(navigator.serviceWorker.controller);
      await Promise.all(regs.map((r) => r.unregister()));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if (hadController) {
        window.location.reload();
      }
    })
    .catch(() => {
      // Ignore SW cleanup errors
    });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
