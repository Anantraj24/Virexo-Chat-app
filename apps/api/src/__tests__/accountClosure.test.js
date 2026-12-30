import { createServer } from 'node:http';
import { io as connectSocket } from 'socket.io-client';
import { generateAccessToken } from '../utils/token.js';
import { initSocketServer } from '../socket/socketServer.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma, signupUser } from './testSetup.js';

const enabledBefore = env.ACCOUNT_CLOSURE_ENABLED;
const password = 'FixturePassword123!';
const close = (actor, body = { confirmation: 'CLOSE ACCOUNT', password }) => request(app)
  .post('/api/v1/auth/close-account').set('Authorization', `Bearer ${actor.token}`).send(body);
const get = (actor, url) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${actor.token}`);
async function signup(prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  const actor = await signupUser(username, `${username}@example.test`, password);
  expect(actor.response.status).toBe(201);
  return actor;
}

beforeEach(async () => { await cleanCollections(); env.ACCOUNT_CLOSURE_ENABLED = true; });
afterAll(async () => { env.ACCOUNT_CLOSURE_ENABLED = enabledBefore; await prisma.$disconnect(); });

it('requires an enabled server, exact confirmation, a current password and a bound login', async () => {
  const actor = await signup('close');
  env.ACCOUNT_CLOSURE_ENABLED = false;
  await close(actor).expect(404);
  env.ACCOUNT_CLOSURE_ENABLED = true;
  for (const body of [{}, { confirmation: 'close account', password }, { confirmation: 'CLOSE ACCOUNT', password, userId: actor.user.id }]) {
    await close(actor, body).expect(400);
  }
  await close(actor, { confirmation: 'CLOSE ACCOUNT', password: 'WrongPassword123!' }).expect(401);
  const legacy = await createTestUser({ passwordHash: (await prisma.user.findUniqueOrThrow({ where: { id: actor.user.id } })).passwordHash });
  await close(legacy).expect(401);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: actor.user.id } })).accountStatus).toBe('active');
});

it('anonymizes only the caller, revokes devices and removes private drafts while preserving peer history', async () => {
  const actor = await signup('close');
  const peer = await signup('peer');
  const second = await request(app).post('/api/v1/auth/login').send({ identifier: actor.user.email, password }).expect(200);
  const direct = await createConversation([{ userId: actor.user.id }, { userId: peer.user.id }], 'direct');
  const group = await createConversation([{ userId: peer.user.id, role: 'owner' }, { userId: actor.user.id }]);
  const message = await prisma.message.create({ data: { conversationId: direct.id, senderId: actor.user.id, content: 'Keep shared history' } });
  await prisma.savedMessage.create({ data: { userId: actor.user.id, messageId: message.id } });
  await prisma.googleIdentity.create({ data: { userId: actor.user.id, subject: 'synthetic-subject' } });
  const userId = actor.user.id;
  const familyId = (await prisma.refreshToken.findFirstOrThrow({ where: { userId } })).familyId;
  await prisma.pushDevice.create({ data: { userId, familyId, identifierHash: 'fixture-device', sealedIdentifier: Buffer.from('fixture') } });
  await prisma.webPushSubscription.create({ data: { userId, familyId, endpointHash: 'fixture-browser', sealedSubscription: Buffer.from('fixture') } });
  const draft = await prisma.privateUpload.create({ data: {
    ownerId: userId, conversationId: direct.id, filename: 'unsent.png', mimeType: 'image/png', type: 'image',
    size: 2, data: Buffer.from([1, 2]), expiresAt: new Date(Date.now() + 60000),
  } });
  const externalKey = `virexo_private/${randomUUID()}`;
  await prisma.privateUpload.create({ data: {
    ownerId: userId, conversationId: direct.id, filename: 'cloud.png', mimeType: 'image/png', type: 'image',
    size: 2, cloudKey: externalKey, cloudResourceType: 'image', expiresAt: new Date(Date.now() + 60000),
  } });
  const claimed = await prisma.privateUpload.create({ data: {
    ownerId: userId, conversationId: direct.id, filename: 'sent.png', mimeType: 'image/png', type: 'image',
    size: 2, data: Buffer.from([1, 2]), expiresAt: new Date(Date.now() + 60000), claimedAt: new Date(),
  } });
  const response = await close(actor).expect(204).expect('Cache-Control', 'no-store');
  expect(response.headers['set-cookie'][0]).toMatch(/^refreshToken=;/);
  const row = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  expect(row).toMatchObject({ displayName: 'Closed account', accountStatus: 'closed', avatarUrl: '', bio: '', isEmailVerified: false });
  expect(row.email).toMatch(/@account\.invalid$/);
  expect(row.username).not.toBe(actor.user.username);
  for (const model of ['refreshToken', 'pushDevice', 'webPushSubscription', 'googleIdentity', 'savedMessage']) {
    expect(await prisma[model].count({ where: { userId } })).toBe(0);
  }
  expect(await prisma.privateUpload.findUnique({ where: { id: draft.id } })).toBeNull();
  expect(await prisma.privateUpload.findUnique({ where: { id: claimed.id } })).not.toBeNull();
  expect(await prisma.privateCloudDeletion.findUnique({ where: { key: externalKey } })).not.toBeNull();
  await prisma.privateCloudDeletion.delete({ where: { key: externalKey } });
  expect(await prisma.conversationMember.count({ where: { userId, conversationId: group.id } })).toBe(0);
  await get(actor, '/auth/me').expect(401);
  await get({ token: second.body.data.accessToken }, '/auth/me').expect(401);
  await request(app).post('/api/v1/auth/refresh').set('Cookie', second.headers['set-cookie']).expect(401);
  await request(app).post('/api/v1/auth/login').send({ identifier: actor.user.email, password }).expect(401);
  await get(peer, `/users/${userId}`).expect(404);
  const search = await get(peer, `/users/search?q=${row.username}`).expect(200);
  expect(search.body.data.users).toEqual([]);
  const history = await get(peer, `/messages/conversation/${direct.id}`).expect(200);
  expect(history.body.data.messages[0]).toMatchObject({ id: message.id, content: 'Keep shared history', sender: { displayName: 'Closed account' } });
  await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${peer.token}`)
    .send({ conversationId: direct.id, content: 'New message' }).expect(403);
  const admin = await createTestUser({ role: 'admin' });
  await request(app).patch(`/api/v1/admin/users/${userId}/status`).set('Authorization', `Bearer ${admin.token}`)
    .send({ accountStatus: 'active' }).expect(404);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).accountStatus).toBe('closed');
});

it('refuses to orphan group, community or platform ownership', async () => {
  const actor = await signup('owner');
  const peer = await signup('peer');
  const userId = actor.user.id;
  const group = await createConversation([{ userId, role: 'owner' }, { userId: peer.user.id }]);
  await close(actor).expect(409);
  await prisma.conversationMember.updateMany({ where: { conversationId: group.id, userId }, data: { role: 'member' } });
  const community = await prisma.communitySpace.create({ data: { name: 'Synthetic space', members: { create: { userId, role: 'owner' } } } });
  await close(actor).expect(409);
  await prisma.communitySpaceMember.deleteMany({ where: { communityId: community.id, userId } });
  await prisma.user.update({ where: { id: userId }, data: { role: 'admin' } });
  await close(actor).expect(409);
  expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).accountStatus).toBe('active');
});

it('disconnects active bound and legacy sockets and rejects their new handshakes', async () => {
  const actor = await signup('socket');
  const server = createServer(app);
  const io = initSocketServer(server);
  const clients = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const tokens = [actor.token, generateAccessToken(actor.user)];
    const socket = token => {
      const client = connectSocket(origin, { auth: { token }, transports: ['websocket'], reconnection: false });
      clients.push(client);
      return client;
    };
    const connected = tokens.map(socket);
    await Promise.all(connected.map(client => new Promise((resolve, reject) => {
      client.once('connect', resolve);
      client.once('connect_error', reject);
    })));
    const disconnected = connected.map(client => new Promise(resolve => client.once('disconnect', resolve)));
    await close(actor).expect(204);
    expect(await Promise.all(disconnected)).toEqual(['io server disconnect', 'io server disconnect']);
    const rejected = tokens.map(socket);
    expect(await Promise.all(rejected.map(client => new Promise((resolve, reject) => {
      client.once('connect', () => reject(new Error('Closed account reconnected')));
      client.once('connect_error', error => resolve(error.message));
    })))).toEqual(['Authentication failed: User no longer exists', 'Authentication failed: User no longer exists']);
  } finally {
    for (const client of clients) client.close();
    await io.close();
  }
});

async function waitForBlockedQuery(tx, pattern, expected) {
  const until = Date.now() + 1800;
  while (Date.now() < until) {
    await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
    const waiting = await tx.$queryRaw`SELECT pid FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE ${pattern}`;
    if (waiting.length >= expected) return;
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  throw new Error('Expected concurrent transactions did not reach their lock wait.');
}

it('serializes closure before concurrent promotion and outgoing send without holding the group lock', async () => {
  const [actor, owner] = await Promise.all([signup('close'), signup('owner')]);
  const group = await createConversation([{ userId: owner.user.id, role: 'owner' }, { userId: actor.user.id }]);
  const direct = await createConversation([{ userId: owner.user.id }, { userId: actor.user.id }], 'direct');
  let closing, promotion, sending, incoming;
  try {
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ConversationMember"
        WHERE "conversationId" = ${group.id} AND "userId" = ${actor.user.id} FOR UPDATE`;
      closing = close(actor).then(response => response);
      await waitForBlockedQuery(tx, '%"ConversationMember"%"conversationId" FOR UPDATE%', 1);
      promotion = request(app).patch(`/api/v1/conversations/${group.id}/members/${actor.user.id}/role`)
        .set('Authorization', `Bearer ${owner.token}`).send({ role: 'admin' }).then(response => response);
      sending = request(app).post('/api/v1/messages').set('Authorization', `Bearer ${actor.token}`)
        .send({ conversationId: group.id, content: 'Do not send after closure' }).then(response => response);
      incoming = request(app).post('/api/v1/messages').set('Authorization', `Bearer ${owner.token}`)
        .send({ conversationId: direct.id, content: 'Do not send to closed account' }).then(response => response);
      await waitForBlockedQuery(tx, '%"User"%"accountStatus"%FOR KEY SHARE%', 3);
      await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${group.id} FOR UPDATE NOWAIT`;
    });
  } finally {
    await Promise.allSettled([closing, promotion, sending, incoming]);
  }
  expect((await closing).status).toBe(204);
  expect((await promotion).status).toBe(400);
  expect((await sending).status).toBe(403);
  expect((await incoming).status).toBe(403);
  expect(await prisma.message.count({ where: { conversationId: direct.id } })).toBe(0);
  expect(await prisma.message.count({ where: { conversationId: group.id } })).toBe(0);
  expect(await prisma.conversationMember.count({ where: { userId: actor.user.id, conversationId: group.id } })).toBe(0);
});
