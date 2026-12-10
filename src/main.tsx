import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { isNativeAndroid } from './lib/androidBridge';
import { initMonitoring } from './lib/monitoring';
import './index.css';

initMonitoring();

// Capacitor Android bundles all web assets locally inside the APK.
// Unregister any PWA Service Worker inside Android WebView so newly installed
// APK updates are never shadowed by a stale Service Worker cache.
if (isNativeAndroid() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then(async (regs) => {
      if (regs.length === 0) return;
      const hadController = Boolean(navigator.serviceWorker.controller);
      const results = await Promise.all(regs.map((r) => r.unregister()));
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if (hadController && results.some(Boolean) && !sessionStorage.getItem('bw_sw_cleared')) {
        sessionStorage.setItem('bw_sw_cleared', '1');
        window.location.reload();
      }
    })
    .catch(() => {
      // Ignore SW cleanup errors
    });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
