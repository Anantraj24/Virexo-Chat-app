import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import Redis from 'ioredis';
import { SOCKET_EVENTS } from '@virexo/shared';
import { afterAll, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { generateAccessToken, generateRefreshToken, hashToken } from '../utils/token.js';
import { assertDisposableDatabase } from './disposableDatabase.js';
import { createConversation, createTestUser, prisma } from './testSetup.js';

const binary = process.env.VIREXO_REDIS_TEST_BIN;
const entry = fileURLToPath(new URL('../index.js', import.meta.url));

afterAll(() => prisma.$disconnect());

async function availablePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function child(command, args, options) {
  const proc = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const exited = once(proc, 'close');
  exited.catch(() => {});
  for (const stream of [proc.stdout, proc.stderr]) stream.on('data', (data) => { output += data; });
  return {
    async match(pattern) {
      for (let i = 0; i < 80; i++) {
        const match = output.match(pattern);
        if (match) return match;
        if (proc.exitCode !== null) break;
        await wait(100);
      }
      throw new Error(`Expected ${pattern} from test process.\n${output}`);
    },
    async stop() {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGTERM');
      const deadline = setTimeout(() => { proc.kill('SIGKILL'); }, 10000);
      try {
        return await exited;
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

function endpoint(base, path, options) {
  return fetch(`${base}${path}`, { ...options, signal: AbortSignal.timeout(3000) });
}

async function status(base, expected) {
  for (let i = 0; i < 45; i++) {
    const response = await endpoint(base, '/ready');
    if (response.status === expected) return;
    await wait(200);
  }
  throw new Error(`Readiness never reached ${expected}`);
}

it.skipIf(!binary)('fans out between live API instances and recovers after stopping Redis', async () => {
  assertDisposableDatabase({ nodeEnv: env.NODE_ENV, databaseUrl: env.DATABASE_URL });
  const root = await mkdtemp(join(tmpdir(), 'virexo-redis-test-'));
  const port = await availablePort();
  const users = [];
  const sockets = [];
  const processes = [];
  let conversation;
  let direct;
  let communityId;
  let inspectRedis;

  async function startRedis() {
    const resource = child(binary, ['--bind', '127.0.0.1', '--port', String(port), '--dir', root, '--save', '', '--appendonly', 'no']);
    processes.push(resource);
    await resource.match(/Ready to accept connections/);
    return resource;
  }

  async function startApi() {
    const resource = child(process.execPath, [entry], { env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: '0',
      DATABASE_URL: env.DATABASE_URL,
      REDIS_URL: '',
      SOCKET_REDIS_URL: `redis://127.0.0.1:${port}`,
      JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET,
      EMAIL_PROVIDER: 'console',
      COMMUNITIES_ENABLED: 'true',
    } });
    processes.push(resource);
    const [, number] = await resource.match(/Server running on port ([0-9]+)/);
    return `http://127.0.0.1:${number}`;
  }

  async function connect(url, account) {
    const socket = io(url, {
      autoConnect: false, auth: { token: account.token },
      transports: ['websocket'], reconnection: false, timeout: 3000,
    });
    sockets.push(socket);
    const connected = new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    socket.connect();
    await connected;
    return socket;
  }

  async function boundLogin(user) {
    const familyId = randomUUID();
    const { token } = generateRefreshToken(user, familyId);
    await prisma.refreshToken.create({ data: {
      userId: user.id, familyId, hash: hashToken(token), expiresAt: new Date(Date.now() + 60_000),
    } });
    return { familyId, token: generateAccessToken(user, familyId) };
  }

  function send(base, sender, content, conversationId = conversation.id) {
    return endpoint(base, '/api/v1/messages', {
      method: 'POST',
      headers: { Authorization: `Bearer ${sender.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId, content }),
    });
  }

  try {
    const alice = await createTestUser(); users.push(alice.user.id);
    const bob = await createTestUser(); users.push(bob.user.id);
    const outsider = await createTestUser(); users.push(outsider.user.id);
    conversation = await createConversation([
      { userId: alice.user.id, role: 'owner' },
      { userId: bob.user.id, role: 'member' },
    ]);

    direct = await createConversation([
      { userId: alice.user.id, role: 'member' },
      { userId: bob.user.id, role: 'member' },
    ], 'direct');

    const [a, b] = await Promise.all([startApi(), startApi()]);
    async function presence(expected, expectedSeen = null) {
      for (let n = 0; n < 20; n++) {
        const response = await endpoint(a, `/api/v1/conversations/${direct.id}/presence`, {
          headers: { Authorization: `Bearer ${alice.token}` },
        });
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const snapshot = (await response.json()).data;
        if (snapshot.status === expected) {
          if (typeof expectedSeen === 'function' ? expectedSeen(snapshot.lastSeen) : snapshot.lastSeen === expectedSeen) return snapshot;
        }
        await wait(100);
      }
      throw new Error(`Expected direct presence status ${expected} and matching last-seen value`);
    }
    await Promise.all([status(a, 503), status(b, 503)]);
    // Exercise initial Redis outages long enough to hit command timeouts.
    await wait(1800);
    let redis = await startRedis();
    await Promise.all([status(a, 200), status(b, 200)]);

    expect((await endpoint(a, `/api/v1/conversations/${direct.id}/presence`, {
      headers: { Authorization: `Bearer ${outsider.token}` },
    })).status).toBe(404);
    await presence('offline');
    let receiver = await connect(b, bob);
    await presence('online');
    const secondDevice = await connect(a, bob);
    await presence('online');
    secondDevice.close();
    await presence('online');
    const beforeOffline = Date.now();
    receiver.close();
    const firstOffline = (await presence('offline', value => value !== null && Date.parse(value) >= beforeOffline - 1000)).lastSeen;
    receiver = await connect(b, bob);
    await presence('online', firstOffline);
    await prisma.user.update({ where: { id: bob.user.id }, data: {
      privacySettings: { showOnlineStatus: false, showLastSeen: true },
    } });
    await presence(null, firstOffline);
    await prisma.user.update({ where: { id: bob.user.id }, data: {
      privacySettings: { showOnlineStatus: true, showLastSeen: false },
    } });
    await presence('online');
    await prisma.user.update({ where: { id: bob.user.id }, data: {
      privacySettings: { showOnlineStatus: true, showLastSeen: true },
    } });
    // Force the live lease to expire in disposable Redis, simulating an abrupt
    // transport loss without slowing this integration by the entire lease TTL.
    inspectRedis = new Redis(`redis://127.0.0.1:${port}`, { enableOfflineQueue: false });
    await once(inspectRedis, 'ready');
    const activityKey = `virexo:presence:activity:v1:${bob.user.id}`;
    const heartbeat = Number(await inspectRedis.hget(activityKey, 'seen'));
    expect(heartbeat).toBeGreaterThan(0);
    await inspectRedis.pexpire(`virexo:presence:v1:${bob.user.id}`, 1);
    const expiredSeen = new Date(heartbeat).toISOString();
    await presence('offline', expiredSeen);
    receiver.close(); // Late cleanup must not invent a newer last-seen value.
    await presence('offline', expiredSeen);
    receiver = await connect(b, bob);
    await presence('online', expiredSeen);
    inspectRedis.disconnect();
    inspectRedis = undefined;
    await prisma.user.update({
      where: { id: bob.user.id },
      data: { privacySettings: { showOnlineStatus: false, showLastSeen: false } },
    });
    await presence(null);
    await prisma.user.update({
      where: { id: bob.user.id },
      data: { privacySettings: { showOnlineStatus: true, showLastSeen: true } },
    });
    await presence('online', expiredSeen);
    expect(await receiver.timeout(2500).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id }))
      .toMatchObject({ success: true });
    let next = once(receiver, SOCKET_EVENTS.MESSAGE_NEW, { signal: AbortSignal.timeout(3500) });
    next.catch(() => {});
    const first = await send(a, alice, 'Across servers');
    expect(first.status).toBe(201);
    expect((await next)[0].message.id).toBe((await first.json()).data.message.id);

    const disconnected = once(receiver, 'disconnect', { signal: AbortSignal.timeout(5000) });
    disconnected.catch(() => {});
    await redis.stop();
    await disconnected;
    await presence(null);
    await Promise.all([status(a, 503), status(b, 503)]);
    expect((await endpoint(a, '/health')).status).toBe(200);
    const offline = await send(a, alice, 'Stored during Redis outage');
    expect(offline.status).toBe(201);
    const storedId = (await offline.json()).data.message.id;

    redis = await startRedis();
    await Promise.all([status(a, 200), status(b, 200)]);
    await presence('offline');
    receiver = await connect(b, bob);
    await presence('online');
    expect(await receiver.timeout(2500).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id }))
      .toMatchObject({ success: true });
    const history = await endpoint(b, `/api/v1/messages/conversation/${conversation.id}`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    });
    expect(history.status).toBe(200);
    expect((await history.json()).data.messages.map((item) => item.id)).toContain(storedId);

    next = once(receiver, SOCKET_EVENTS.MESSAGE_NEW, { signal: AbortSignal.timeout(3500) });
    next.catch(() => {});
    const after = await send(a, alice, 'Live again');
    expect(after.status).toBe(201);
    expect((await next)[0].message.id).toBe((await after.json()).data.message.id);

    const removed = await endpoint(a, `/api/v1/conversations/${conversation.id}/members/${bob.user.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(removed.status).toBe(200);
    const receivedAfterRemoval = [];
    receiver.on(SOCKET_EVENTS.MESSAGE_NEW, (event) => receivedAfterRemoval.push(event));
    const rejectedJoin = await receiver.timeout(2500).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, {
      conversationId: conversation.id,
    });
    expect(rejectedJoin.success).toBe(false);
    expect((await send(a, alice, 'After membership removal')).status).toBe(201);
    await wait(500);
    expect(receivedAfterRemoval).toEqual([]);

    const postCommunity = (base, token, path = '', body = {}) => endpoint(base, `/api/v1/communities${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const created = await postCommunity(a, alice.token, '', { name: 'Redis moderation fixture', visibility: 'public' });
    expect(created.status).toBe(201);
    communityId = (await created.json()).data.community.id;
    expect((await postCommunity(b, bob.token, `/${communityId}/join`)).status).toBe(200);
    const createdChannel = await postCommunity(a, alice.token, `/${communityId}/channels`, { name: 'Remote moderation' });
    expect(createdChannel.status).toBe(201);
    const channelId = (await createdChannel.json()).data.channel.id;
    expect((await postCommunity(b, bob.token, `/${communityId}/channels/${channelId}/join`)).status).toBe(200);
    for (const conversationId of [channelId, direct.id]) {
      expect(await receiver.timeout(2500).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId }))
        .toMatchObject({ success: true });
    }
    const revokedChannel = once(receiver, SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, { signal: AbortSignal.timeout(5000) });
    revokedChannel.catch(() => {});
    const delivered = [];
    receiver.on(SOCKET_EVENTS.MESSAGE_NEW, (message) => delivered.push(message));
    expect((await postCommunity(a, alice.token, `/${communityId}/bans/${bob.user.id}`)).status).toBe(204);
    expect((await revokedChannel)[0]).toMatchObject({ conversationId: channelId });

    // Observe fan-out before any manual room rejoin so this tests automatic eviction.
    expect((await send(a, alice, 'After remote channel ban', channelId)).status).toBe(201);
    const directDelivery = once(receiver, SOCKET_EVENTS.MESSAGE_NEW, { signal: AbortSignal.timeout(5000) });
    directDelivery.catch(() => {});
    const untouched = await send(a, alice, 'Unrelated direct conversation', direct.id);
    expect(untouched.status).toBe(201);
    const untouchedId = (await untouched.json()).data.message.id;
    expect((await directDelivery)[0]).toMatchObject({ conversationId: direct.id, message: { id: untouchedId } });
    expect(delivered.map(({ message }) => message.id)).toEqual([untouchedId]);
    expect((await endpoint(b, `/api/v1/messages/conversation/${channelId}`, {
      headers: { Authorization: `Bearer ${bob.token}` },
    })).status).toBe(403);

    receiver.close();
    await presence('offline', value => value !== null && Date.parse(value) > Date.parse(expiredSeen));

    const keep = await boundLogin(bob.user);
    const revoke = await boundLogin(bob.user);
    const keptSocket = await connect(a, keep);
    const revokedSocket = await connect(b, revoke);
    const disconnectedRemotely = once(revokedSocket, 'disconnect', { signal: AbortSignal.timeout(5000) });
    disconnectedRemotely.catch(() => {});
    const headers = { Authorization: `Bearer ${keep.token}` };
    expect((await endpoint(a, `/api/v1/auth/sessions/${revoke.familyId}`, {
      method: 'DELETE', headers,
    })).status).toBe(200);
    await disconnectedRemotely;
    expect(keptSocket.connected).toBe(true);
    expect((await endpoint(a, '/api/v1/auth/me', { headers })).status).toBe(200);
    expect((await endpoint(b, '/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${revoke.token}` },
    })).status).toBe(401);
    await expect(connect(b, revoke)).rejects.toThrow('Login session has ended');
  } finally {
    inspectRedis?.disconnect();
    for (const socket of sockets) socket.close();
    await Promise.allSettled(processes.map((proc) => proc.stop()));
    if (conversation) await prisma.conversation.delete({ where: { id: conversation.id } });
    if (direct) await prisma.conversation.delete({ where: { id: direct.id } });
    if (communityId) {
      await prisma.conversation.deleteMany({ where: { communityId } });
      await prisma.communitySpace.delete({ where: { id: communityId } });
    }
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await rm(root, { recursive: true, force: true });
  }
}, 50000);
