import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';

const source = readFileSync(new URL('../apps/web/public/push/sw.js', import.meta.url), 'utf8');

function setup(windows = []) {
  const handlers = new Map();
  const effects = [];
  const origin = 'https://virexo-fixture.example';
  runInNewContext(source, {
    URL,
    self: {
      location: { origin },
      addEventListener: (event, handler) => handlers.set(event, handler),
      registration: { showNotification: async (title, options) => effects.push([title, options.body, options.tag]) },
      clients: { matchAll: async () => windows, openWindow: async (url) => effects.push(url) },
    },
  });
  const emit = async (event, extras) => {
    const work = [];
    handlers.get(event)({ ...extras, waitUntil: (effect) => work.push(effect) });
    await Promise.all(work);
  };
  return { effects, origin, emit };
}

test('ignores malformed data and never displays text supplied by a push sender', async () => {
  const worker = setup();
  await worker.emit('push', { data: { json: () => { throw new Error('invalid'); } } });
  await worker.emit('push', { data: { json: () => ({ kind: 'unrecognized' }) } });
  assert.deepEqual(worker.effects, []);
  await worker.emit('push', { data: { json: () => ({ kind: 'sync_messages', title: 'Do not display', body: 'Private message' }) } });
  assert.deepEqual(worker.effects, [['Virexo', 'You have a chat update.', 'virexo-chat-updates']]);
});

test('click opens only the fixed application origin, ignoring notification-supplied URLs', async () => {
  const worker = setup([{ url: 'https://foreign.example/', focus: () => { throw new Error('foreign window'); } }]);
  let closed = false;
  await worker.emit('notificationclick', { notification: { tag: 'virexo-chat-updates', data: { url: 'https://foreign.example' }, close: () => { closed = true; } } });
  assert.equal(closed, true);
  assert.deepEqual(worker.effects, [worker.origin + '/']);
});
