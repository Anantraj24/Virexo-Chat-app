self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (!['sync_messages', 'sync_calls'].includes(payload?.kind)) return;
  const call = payload.kind === 'sync_calls';
  event.waitUntil(self.registration.showNotification('Virexo', {
    body: call ? 'You have a call update.' : 'You have a chat update.',
    tag: call ? 'virexo-call-updates' : 'virexo-chat-updates',
  }));
});

self.addEventListener('notificationclick', (event) => {
  if (!['virexo-chat-updates', 'virexo-call-updates'].includes(event.notification.tag)) return;
  event.notification.close();
  event.waitUntil((async () => {
    const origin = self.location.origin;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === origin);
    if (existing) {
      if (event.notification.tag === 'virexo-call-updates') existing.postMessage({ kind: 'open_call_update' });
      return existing.focus();
    }
    return self.clients.openWindow(origin + '/');
  })());
});
