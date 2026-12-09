/** Healthy integration check, restricted to disposable local app instances. */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';

const [first = 'http://127.0.0.1:5000', second = first] = process.argv.slice(2).map((value) => new URL(value).origin);
assert([first, second].every((origin) => new URL(origin).hostname === '127.0.0.1'), 'Smoke test must point at local fixtures');
const run = randomBytes(4).toString('hex');
const password = 'Smoke-test-pass-78!';
const auth = 'http://localhost:5000';
const api = async (base, path, { method = 'GET', body, token, cookie } = {}) => {
  const response = await fetch(base + '/api/v1' + path, {
    method,
    headers: {
      Origin: auth,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(7000),
  });
  const payload = await response.json();
  assert(response.ok, method + ' ' + path + ': ' + (payload.error?.message || response.status));
  return { ...payload.data, cookie: response.headers.get('set-cookie')?.split(';')[0] };
};
const socket = (base, token) => io(base, { auth: { token }, transports: ['websocket'], autoConnect: false, reconnection: false });
const event = (client, name) => new Promise((resolve, reject) => {
  const stop = setTimeout(() => reject(new Error(name + ' not received')), 6000);
  client.once(name, (...data) => { clearTimeout(stop); resolve(data[0]); });
});
const signup = (base, prefix) => api(base, '/auth/signup', { method: 'POST', body: { username: prefix + run, email: prefix + run + '@example.test', password } });
const send = (base, token, body) => api(base, '/messages', { method: 'POST', token, body });
const firstUser = await signup(first, 'alpha');
const secondUser = await signup(second, 'bravo');
const login = await api(first, '/auth/login', { method: 'POST', body: { identifier: 'alpha' + run, password } });
assert(login.cookie);
const refreshed = await api(second, '/auth/refresh', { method: 'POST', cookie: login.cookie });
assert.equal(refreshed.user.id, firstUser.user.id);
const { conversation } = await api(first, '/conversations/direct', { method: 'POST', token: refreshed.accessToken, body: { recipientId: secondUser.user.id } });
const listener = socket(second, secondUser.accessToken);
try {
  const connected = event(listener, 'connect');
  listener.connect();
  await connected;
  const payload = { conversationId: conversation.id, content: 'A message from a disposable local smoke test.', idempotencyKey: randomUUID() };
  const incoming = event(listener, 'message:new');
  const { message } = await send(first, refreshed.accessToken, payload);
  assert.equal((await incoming).message.id, message.id);
  const retried = await send(second, refreshed.accessToken, payload);
  assert.equal(retried.message.id, message.id);
  const history = await api(second, '/messages/conversation/' + conversation.id, { token: secondUser.accessToken });
  assert.equal(history.messages.filter((entry) => entry.id === message.id).length, 1);
  const replyEvent = event(listener, 'message:new');
  const { message: reply } = await send(first, refreshed.accessToken, { conversationId: conversation.id, content: 'A reply.', replyTo: message.id, idempotencyKey: randomUUID() });
  assert.equal((await replyEvent).message.id, reply.id);
  console.log('PASS: signup, login, refresh across app instances, direct conversation, live socket delivery, retry deduplication, persisted history and reply');
} finally { listener.disconnect(); }
