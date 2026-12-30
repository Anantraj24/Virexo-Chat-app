import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { generateAccessToken } from '../utils/token.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const initialCalls = env.DIRECT_CALLS_ENABLED;
beforeEach(async () => { await cleanCollections(); env.DIRECT_CALLS_ENABLED = true; });
afterAll(async () => { env.DIRECT_CALLS_ENABLED = initialCalls; await prisma.$disconnect(); });

const as = (actor, method, path) => request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${actor.token}`);
const set = (actor, peer, blocked) => as(actor, 'put', `/users/${peer.user.id}/block`).send({ blocked });
const get = (actor, peer) => as(actor, 'get', `/users/${peer.user.id}/block`);
const open = (actor, peer) => as(actor, 'post', '/conversations/direct').send({ recipientId: peer.user.id });
const post = (actor, id, content, idempotencyKey) => as(actor, 'post', '/messages').send({ conversationId: id, content, idempotencyKey });

async function actor() {
  const account = await createTestUser();
  const family = randomUUID();
  await prisma.refreshToken.create({ data: {
    userId: account.user.id, familyId: family, hash: randomUUID(), expiresAt: new Date(Date.now() + 600_000),
  } });
  return { ...account, token: generateAccessToken(account.user, family), family };
}

it('only exposes own block preferences and scoped stable pages; independently unblocks each direction', async () => {
  const [a, b, c] = await Promise.all([actor(), actor(), actor()]);
  await set(a, a, true).expect(404);
  await as(a, 'put', '/users/unknown/block').send({ blocked: true }).expect(404);
  for (const invalid of [{}, { blocked: 'true' }, { blocked: true, userId: c.user.id }]) {
    await as(a, 'put', `/users/${b.user.id}/block`).send(invalid).expect(400);
  }
  const responses = await Promise.all([set(a, b, true), set(a, b, true), set(a, c, true)]);
  expect(responses.map(row => row.status)).toEqual([200, 200, 200]);
  expect(await prisma.directContactBlock.count()).toBe(2);
  expect((await get(a, b).expect(200)).body.data).toEqual({ blocked: true });
  expect((await get(b, a).expect(200)).body.data).toEqual({ blocked: false });
  const first = (await as(a, 'get', '/users/blocked?limit=1').expect(200).expect('Cache-Control', 'private, no-store')).body.data;
  const next = (await as(a, 'get', `/users/blocked?limit=1&before=${first.next}`).expect(200)).body.data;
  expect(new Set([...first.contacts, ...next.contacts].map(row => row.id))).toEqual(new Set([b.user.id, c.user.id]));
  expect(next.next).toBeNull();
  expect(Object.keys(first.contacts[0]).sort()).toEqual(['displayName', 'id', 'username']);
  await as(b, 'get', `/users/blocked?before=${first.next}`).expect(404);
  expect((await as(b, 'get', '/users/blocked').expect(200)).body.data.contacts).toEqual([]);
  await open(b, a).expect(403);
  await set(b, a, true).expect(200);
  await set(a, b, false).expect(200);
  await open(a, b).expect(403);
  await set(b, a, false).expect(200);
  await open(a, b).expect(201);
});

it('preserves existing history and retries but denies new direct messages, replies and forwarding while allowing shared groups', async () => {
  const [a, b, c] = await Promise.all([actor(), actor(), actor()]);
  const room = (await open(a, b).expect(201)).body.data.conversation;
  const group = await createConversation([{ userId: a.user.id }, { userId: b.user.id }, { userId: c.user.id }]);
  const original = (await post(a, room.id, 'Before block', 'previous-send').expect(201)).body.data.message;
  const source = (await post(a, group.id, 'Group message', 'group-source').expect(201)).body.data.message;
  await set(b, a, true).expect(200);
  await open(a, b).expect(200); // history remains accessible
  expect((await post(a, room.id, 'Before block', 'previous-send').expect(200)).body.data.message.id).toBe(original.id);
  await post(a, room.id, 'New blocked message', 'blocked-key').expect(403);
  await post(b, room.id, 'Other direction', 'blocked-other').expect(403);
  await as(a, 'post', '/messages').send({ conversationId: room.id, content: 'Reply', replyTo: original.id }).expect(403);
  await as(a, 'post', `/messages/${source.id}/forward`).send({ conversationId: room.id }).expect(403);
  expect(await prisma.message.count({ where: { conversationId: room.id } })).toBe(1);
  await post(b, group.id, 'Groups unaffected', 'group-after').expect(201);
  await set(b, a, false).expect(200);
  await post(a, room.id, 'After unblocking', 'unblocked-send').expect(201);
});

it('serializes block changes with queued direct writes against the same room', async () => {
  const [a, b] = await Promise.all([actor(), actor()]);
  const room = (await open(a, b).expect(201)).body.data.conversation;
  let pending;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${room.id} FOR NO KEY UPDATE`;
    await tx.directContactBlock.create({ data: { ownerId: b.user.id, peerId: a.user.id } });
    pending = post(a, room.id, 'Racing write', 'racing-send').then(result => result);
    await new Promise(resolve => setTimeout(resolve, 80));
  });
  expect((await pending).status).toBe(403);
  expect(await prisma.message.count({ where: { conversationId: room.id } })).toBe(0);
});

it('denies new calls, ends current server sessions and keeps unrelated calls available', async () => {
  const [a, b, c] = await Promise.all([actor(), actor(), actor()]);
  const room = (await open(a, b).expect(201)).body.data.conversation;
  const elsewhere = (await open(b, c).expect(201)).body.data.conversation;
  const start = (from, target) => as(from, 'post', '/calls').send({ conversationId: target.id, kind: 'audio' });
  const ring = (await start(a, room).expect(201)).body.data.call;
  await as(b, 'post', `/calls/${ring.id}/actions`).send({ action: 'accept' }).expect(200);
  await set(b, a, true).expect(200);
  const ended = (await as(a, 'get', `/calls/${ring.id}`).expect(200)).body.data.call;
  expect(ended).toMatchObject({ state: 'ended', reason: 'hangup', selectedSession: false });
  await as(a, 'get', `/calls/${ring.id}/ice`).expect(404);
  await start(a, room).expect(404);
  await start(b, room).expect(404);
  await start(c, elsewhere).expect(201);
});
