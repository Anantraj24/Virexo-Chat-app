import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const script = new URL('/shell-worker.js', window.location.origin).href;
  if (import.meta.env.VITE_ANONYMOUS_OFFLINE_SHELL === 'true') {
    void navigator.serviceWorker.register(script).catch(() => {});
  } else {
    void navigator.serviceWorker.getRegistration('/').then(async (registration) => {
      const workers = [registration?.active, registration?.waiting, registration?.installing].filter(Boolean);
      if (workers.length && workers.every((worker) => worker.scriptURL === script)) await registration.unregister();
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('virexo-anonymous-shell-')).map((key) => window.caches.delete(key)));
      }
    }).catch(() => {});
  }
}
