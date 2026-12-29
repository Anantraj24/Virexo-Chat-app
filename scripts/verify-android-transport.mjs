import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { io as createClient } from 'socket.io-client';
import { SOCKET_EVENTS } from '@virexo/shared';
import { localVerificationEnv } from './verification-env.mjs';

Object.assign(process.env, localVerificationEnv(process.env), {
  PUSH_DEVICE_REGISTRATION_ENABLED: 'true',
  PUSH_REGISTRY_KEY: randomBytes(32).toString('base64'),
});
const [{ default: app }, { initSocketServer }, { default: prisma }, { verifyAccessToken }] = await Promise.all([
  import('../apps/api/src/app.js'),
  import('../apps/api/src/socket/socketServer.js'),
  import('../apps/api/src/config/prisma.js'),
  import('../apps/api/src/utils/token.js'),
]);
const server = http.createServer(app);
const io = initSocketServer(server);
const liveClients = [];

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, payload, accessToken) => {
    const response = await globalThis.fetch(`${origin}/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify(payload),
      signal: globalThis.AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Synthetic API setup failed (${response.status} at ${path}).`);
    return (await response.json()).data;
  };

  const id = randomUUID().slice(0, 8);
  const password = `SyntheticTest-${randomUUID()}`;
  const create = (name) => {
    const username = `native_${name}_${id}`;
    return post('/auth/signup', { username, email: `${username}@example.test`, password });
  };
  const [owner, peer] = await Promise.all([create('owner'), create('peer')]);
  const { conversation } = await post('/conversations/direct', { recipientId: peer.user.id }, owner.accessToken);
  // Exercise the same two accounts through independent Kotlin and Socket.IO sessions.
  const webOwner = await post('/auth/login', { identifier: owner.user.username, password, rememberMe: false });
  const liveMessages = [];
  for (const token of [webOwner.accessToken, peer.accessToken]) {
    const messages = [];
    const client = createClient(origin, {
      transports: ['websocket'], auth: { token }, autoConnect: false, reconnection: false, forceNew: true,
    });
    liveClients.push(client);
    liveMessages.push(messages);
    client.on(SOCKET_EVENTS.MESSAGE_NEW, ({ conversationId, message }) => {
      if (conversationId === conversation.id) messages.push(message);
    });
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        globalThis.clearTimeout(timer);
        client.off('connect', connected);
        client.off('connect_error', failed);
      };
      const connected = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('Synthetic realtime session could not connect.')); };
      const timer = globalThis.setTimeout(failed, 5_000);
      client.once('connect', connected);
      client.once('connect_error', failed);
      client.connect();
    });
    const joined = await client.timeout(5_000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id });
    assert.equal(joined?.success, true);
    assert.equal(joined?.conversationId, conversation.id);
  }

  const endedOwner = new Promise(resolve => liveClients[0].once('disconnect', resolve));
  const args = ['--no-daemon', '--rerun-tasks', ':transport:test'];
  if (process.env.VIREXO_GRADLE_OFFLINE === 'true') args.unshift('--offline');
  const windows = process.platform === 'win32';
  const gradle = spawn(windows ? 'cmd.exe' : './gradlew', windows ? ['/d', '/c', 'gradlew.bat', ...args] : args, {
    cwd: fileURLToPath(new URL('../apps/android/', import.meta.url)),
    env: {
      ...process.env,
      VIREXO_ANDROID_TEST_ORIGIN: origin,
      VIREXO_ANDROID_TEST_PUSH: 'true',
      VIREXO_ANDROID_TEST_USER: owner.user.username,
      VIREXO_ANDROID_TEST_PASSWORD: password,
      VIREXO_ANDROID_TEST_ROOM_ID: conversation.id,
      VIREXO_ANDROID_TEST_OTHER_SESSION: verifyAccessToken(webOwner.accessToken).sid,
      VIREXO_ANDROID_TEST_PEER_SESSION: verifyAccessToken(peer.accessToken).sid,
    },
    stdio: 'inherit',
  });
  const [code] = await once(gradle, 'exit');
  assert.equal(code, 0, 'Kotlin transport verification failed');
  const expected = ['Synthetic Android network test', 'Synthetic offline item'];
  for (const received of liveMessages) {
    assert.deepEqual(received.map(({ content }) => content), expected);
    assert.equal(new Set(received.map(({ id }) => id)).size, expected.length);
    assert.ok(received.every(({ senderId }) => senderId === owner.user.id));
  }
  assert.deepEqual(liveMessages[0].map(({ id }) => id), liveMessages[1].map(({ id }) => id));
  const disconnected = await Promise.race([endedOwner.then(() => true), new Promise(resolve => { const timer = globalThis.setTimeout(() => resolve(false), 5000); timer.unref(); })]);
  assert.equal(disconnected, true, 'The revoked same-account Socket.IO client must disconnect');
  assert.ok(liveClients[1].connected, 'The unrelated account remains connected');
} finally {
  for (const client of liveClients) client.disconnect();
  await io.close();
  await prisma.$disconnect();
}
