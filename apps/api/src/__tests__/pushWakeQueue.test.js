import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { digestRegistration, sealRegistration } from '../services/push/sealedRegistration.js';
import { drainPushWakes, queueDirectWake } from '../services/push/pushWakeQueue.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const flags = [env.PUSH_DEVICE_REGISTRATION_ENABLED, env.PUSH_WAKE_QUEUE_ENABLED];
beforeEach(async () => {
  await cleanCollections();
  env.PUSH_DEVICE_REGISTRATION_ENABLED = false;
  env.PUSH_WAKE_QUEUE_ENABLED = false;
});
afterAll(async () => {
  [env.PUSH_DEVICE_REGISTRATION_ENABLED, env.PUSH_WAKE_QUEUE_ENABLED] = flags;
  await prisma.$disconnect();
});

async function fixture() {
  const [owner, member] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id }, { userId: member.user.id }], 'direct');
  const familyId = randomUUID();
  const key = randomBytes(32);
  const identifier = randomBytes(17).toString('base64url');
  const now = new Date(Date.now() + 2_000);
  await prisma.refreshToken.create({
    data: { userId: member.user.id, familyId, hash: randomUUID(), expiresAt: new Date(now.getTime() + 60 * 60_000) },
  });
  const device = await prisma.pushDevice.create({ data: {
    userId: member.user.id, familyId, identifierHash: digestRegistration(identifier),
    sealedIdentifier: sealRegistration(identifier, member.user.id, familyId, key),
  } });
  const addMessage = (time = now) => prisma.message.create({ data: {
    conversationId: room.id, senderId: owner.user.id, content: 'Synthetic content never passed to the wake transport',
    createdAt: time,
  } });
  return { owner, member, room, device, key, identifier, now, addMessage };
}

it('queues only the authorized direct recipient when flags are enabled and prevents duplicate worker claims', async () => {
  const f = await fixture();
  env.PUSH_DEVICE_REGISTRATION_ENABLED = true;
  env.PUSH_WAKE_QUEUE_ENABLED = true;
  await prisma.conversationMember.updateMany({
    where: { userId: f.member.user.id }, data: { lastReadAt: new Date(0) },
  });
  await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${f.owner.token}`)
    .send({ conversationId: f.room.id, content: 'Test wake' }).expect(201);
  await expect.poll(() => prisma.pushWake.count()).toBe(1);
  // A real HTTP request can take longer than the fixture's initial +2s clock.
  // Claim at the actual persisted retry boundary, not before the wake is due.
  const due = await prisma.pushWake.findFirstOrThrow();
  const workerTime = new Date(Math.max(+f.now, +due.retryAt));
  expect(workerTime < due.expiresAt).toBe(true);
  const seen = [];
  const worker = { now: () => workerTime, key: f.key, transport: {
    sendWake: async (...args) => { seen.push(args); return { status: 'accepted' }; },
  } };
  const results = await Promise.all([drainPushWakes(prisma, worker), drainPushWakes(prisma, worker)]);
  expect(results.reduce((total, r) => total + (r.accepted ?? 0), 0)).toBe(1);
  expect(seen).toEqual([[f.identifier]]);
  expect(await prisma.pushWake.count()).toBe(0);
});

it('coalesces to the newest message and discards a wake once read', async () => {
  const f = await fixture();
  const older = await f.addMessage(new Date(f.now.getTime() - 100));
  const newer = await f.addMessage();
  await queueDirectWake(prisma, newer, f.now);
  await queueDirectWake(prisma, older, f.now);
  expect((await prisma.pushWake.findFirstOrThrow()).messageId).toBe(newer.id);
  await prisma.conversationMember.updateMany({
    where: { userId: f.member.user.id }, data: { lastReadAt: f.now },
  });
  const result = await drainPushWakes(prisma, {
    now: () => f.now, key: f.key, transport: { sendWake: async () => { throw new Error('not eligible'); } },
  });
  expect(result).toEqual({ skipped: 1 });
  expect(await prisma.pushWake.count()).toBe(0);
});

it('backs off after a temporary error and removes only a provider-confirmed unregistered installation', async () => {
  const f = await fixture();
  await queueDirectWake(prisma, await f.addMessage(), f.now);
  const worker = (status, now = f.now) => ({ key: f.key, now: () => now, transport: {
    sendWake: async () => ({ status }),
  } });
  expect(await drainPushWakes(prisma, worker('retryable'))).toEqual({ retryable: 1 });
  expect(await prisma.pushDevice.count()).toBe(1);
  expect(await drainPushWakes(prisma, worker('accepted'))).toEqual({});
  expect(await drainPushWakes(prisma, worker('unregistered', new Date(f.now.getTime() + 5_001)))).toEqual({ unregistered: 1 });
  expect(await prisma.pushDevice.count()).toBe(0);
  expect(await prisma.pushWake.count()).toBe(0);
});

it('checks session status immediately before sending and does not dispatch after revocation', async () => {
  const f = await fixture();
  await queueDirectWake(prisma, await f.addMessage(), f.now);
  await prisma.refreshToken.deleteMany({ where: { userId: f.member.user.id } });
  let sent = 0;
  expect(await drainPushWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake: async () => {
    sent++;
    return { status: 'accepted' };
  } } })).toEqual({ skipped: 1 });
  expect(sent).toBe(0);
});

it('never loses a newer wake committed while the previous provider request is in flight', async () => {
  const f = await fixture();
  const older = await f.addMessage(new Date(f.now.getTime() - 100));
  const newer = await f.addMessage();
  await queueDirectWake(prisma, older, f.now);
  const first = await drainPushWakes(prisma, {
    now: () => f.now, key: f.key, transport: {
      sendWake: async () => { await queueDirectWake(prisma, newer, f.now); return { status: 'accepted' }; },
    },
  });
  expect(first).toEqual({ accepted: 1 });
  const next = await prisma.pushWake.findFirstOrThrow();
  expect(next).toMatchObject({ messageId: newer.id, revision: 2, leaseToken: null, attempts: 0 });
  expect(await drainPushWakes(prisma, {
    now: () => f.now, key: f.key, transport: { sendWake: async () => ({ status: 'accepted' }) },
  })).toEqual({ accepted: 1 });
  expect(await prisma.pushWake.count()).toBe(0);
});

it('honors the recipient conversation mute before enqueue and again before dispatch', async () => {
  const f = await fixture();
  const member = await prisma.conversationMember.findUniqueOrThrow({ where: { userId_conversationId: {
    userId: f.member.user.id, conversationId: f.room.id,
  } } });
  await prisma.conversationMute.create({ data: { memberId: member.id } });
  await queueDirectWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.pushWake.count()).toBe(0);
  await prisma.conversationMute.delete({ where: { memberId: member.id } });
  await queueDirectWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.pushWake.count()).toBe(1);
  await prisma.conversationMute.create({ data: { memberId: member.id } });
  let sent = 0;
  expect(await drainPushWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake: async () => {
    sent++; return { status: 'accepted' };
  } } })).toEqual({ skipped: 1 });
  expect(sent).toBe(0);
  expect(await prisma.pushWake.count()).toBe(0);
  expect(await prisma.pushDevice.count()).toBe(1);
});

it('skips an existing and a later Android wake while either direct participant has blocked contact', async () => {
  const f = await fixture();
  const old = await f.addMessage();
  await queueDirectWake(prisma, old, f.now);
  expect(await prisma.pushWake.count()).toBe(1);
  await request(app).put(`/api/v1/users/${f.owner.user.id}/block`).set('Authorization', `Bearer ${f.member.token}`).send({ blocked: true }).expect(200);
  let calls = 0;
  const worker = { key: f.key, now: () => f.now, transport: { sendWake: async () => { calls++; return { status: 'accepted' }; } } };
  expect(await drainPushWakes(prisma, worker)).toEqual({ skipped: 1 });
  await queueDirectWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.pushWake.count()).toBe(0);
  expect(calls).toBe(0);
  expect(await prisma.pushDevice.count()).toBe(1);
});
