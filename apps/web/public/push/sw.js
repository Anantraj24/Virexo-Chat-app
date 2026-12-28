self.addEventListener('push', (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (payload?.kind !== 'sync_messages') return;
  event.waitUntil(self.registration.showNotification('Virexo', {
    body: 'You have a chat update.',
    tag: 'virexo-chat-updates',
  }));
});

self.addEventListener('notificationclick', (event) => {
  if (event.notification.tag !== 'virexo-chat-updates') return;
  event.notification.close();
  event.waitUntil((async () => {
    const origin = self.location.origin;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => new URL(client.url).origin === origin);
    if (existing) return existing.focus();
    return self.clients.openWindow(origin + '/');
  })());
});
