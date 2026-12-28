const script = '/push/sw.js';
const scope = '/push/';

function applicationServerKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{87}$/.test(value)) {
    throw new Error('Browser notifications are not configured.');
  }
  const bytes = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='), (letter) => letter.charCodeAt(0));
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('Browser notifications are not configured.');
  return bytes;
}

async function waitForActivation(registration) {
  if (registration.active?.state === 'activated') return registration;
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw new Error('Could not start browser notifications.');
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('Browser notifications did not start in time.')), 8000);
    function finish(error) {
      clearTimeout(timeout);
      worker.removeEventListener('statechange', onStateChange);
      if (error) reject(error);
      else resolve();
    }
    function onStateChange() {
      if (worker.state === 'activated') finish();
      else if (worker.state === 'redundant') finish(new Error('Could not start browser notifications.'));
    }
    worker.addEventListener('statechange', onStateChange);
    onStateChange();
  });
  return registration;
}

export function canUseBrowserPush(surface = globalThis) {
  return Boolean(surface.isSecureContext && surface.Notification && surface.PushManager &&
    surface.navigator?.serviceWorker && surface.Notification.permission !== 'denied');
}

/** Invoke directly inside an explicit Enable notifications action. */
export async function enableBrowserPush(publicKey, registerSubscription, surface = globalThis) {
  if (!canUseBrowserPush(surface)) throw new Error('Browser notifications are unavailable.');
  const key = applicationServerKey(publicKey);
  if (await surface.Notification.requestPermission() !== 'granted') {
    throw new Error('Browser notification permission was not granted.');
  }
  const registration = await waitForActivation(await surface.navigator.serviceWorker.register(script, { scope }));
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  try { await registerSubscription(subscription.toJSON()); }
  catch (error) {
    if (!existing) await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

export async function disableBrowserPush(revokeSubscription, surface = globalThis) {
  await revokeSubscription();
  const registration = await surface.navigator?.serviceWorker?.getRegistration(scope);
  if (registration?.scope !== new URL(scope, surface.location.origin).href) return;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
