import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import { resolve } from 'node:path';
import process from 'node:process';
import { expect, it, vi } from 'vitest';

function worker() {
  const events = {};
  const sameOrigin = { url: 'https://virexo.example/chat', focus: vi.fn(), postMessage: vi.fn() };
  const otherOrigin = { url: 'https://outside.example/', focus: vi.fn(), postMessage: vi.fn() };
  const self = {
    location: { origin: 'https://virexo.example' },
    registration: { showNotification: vi.fn() },
    clients: { matchAll: vi.fn(async () => [otherOrigin, sameOrigin]), openWindow: vi.fn() },
    addEventListener: (name, handler) => { events[name] = handler; },
  };
  runInNewContext(readFileSync(resolve(process.cwd(), 'public/push/sw.js'), 'utf8'), { self, URL });
  return { events, self, sameOrigin, otherOrigin };
}

it('displays only a generic call update and ignores unsupported payloads', async () => {
  const { events, self } = worker();
  events.push({ data: { json: () => ({ kind: 'untrusted', caller: 'private' }) }, waitUntil: vi.fn() });
  expect(self.registration.showNotification).not.toHaveBeenCalled();
  events.push({ data: { json: () => ({ kind: 'sync_calls', caller: 'private', id: 'private' }) }, waitUntil: vi.fn() });
  expect(self.registration.showNotification).toHaveBeenCalledWith('Virexo', {
    body: 'You have a call update.', tag: 'virexo-call-updates',
  });
});

it('opens only its own app, emits a generic refresh hint, and never forwards notification contents', async () => {
  const { events, self, sameOrigin, otherOrigin } = worker();
  let work;
  const close = vi.fn();
  events.notificationclick({ notification: { tag: 'virexo-call-updates', close, data: { callId: 'private' } },
    waitUntil: (p) => { work = p; } });
  await work;
  expect(close).toHaveBeenCalledOnce();
  expect(sameOrigin.focus).toHaveBeenCalledOnce();
  expect(sameOrigin.postMessage).toHaveBeenCalledWith({ kind: 'open_call_update' });
  expect(otherOrigin.focus).not.toHaveBeenCalled();
  expect(otherOrigin.postMessage).not.toHaveBeenCalled();
  self.clients.matchAll.mockResolvedValueOnce([otherOrigin]);
  events.notificationclick({ notification: { tag: 'virexo-call-updates', close }, waitUntil: p => { work = p; } });
  await work;
  expect(self.clients.openWindow).toHaveBeenCalledWith('https://virexo.example/');
});
