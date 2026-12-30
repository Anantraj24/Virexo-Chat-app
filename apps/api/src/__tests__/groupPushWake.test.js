import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import * as webPush from 'web-push';
import app from '../app.js';
import { env } from '../config/env.js';
import { digestRegistration, sealRegistration, sealWebSubscription } from '../services/push/sealedRegistration.js';
import { drainPushWakes, drainBrowserWakes, queueGroupWake, queueGroupBrowserWake } from '../services/push/pushWakeQueue.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const flags = ['PUSH_DEVICE_REGISTRATION_ENABLED', 'PUSH_WAKE_QUEUE_ENABLED',
  'WEB_PUSH_REGISTRATION_ENABLED', 'WEB_PUSH_WAKE_QUEUE_ENABLED'];
const prior = flags.map(key => env[key]);
beforeEach(async () => { await cleanCollections(); for (const key of flags) env[key] = false; });
afterAll(async () => { flags.forEach((key, i) => { env[key] = prior[i]; }); await prisma.$disconnect(); });

async function fixture() {
  const [sender, all, mention, silent, outsider] = await Promise.all(Array.from({ length: 5 }, () => createTestUser()));
  const room = await createConversation([sender, all, mention, silent].map(actor => ({ userId: actor.user.id })));
  const key = randomBytes(32);
  const devices = new Map();
  const now = new Date(Date.now() + 2000);
  for (const actor of [sender, all, mention, silent, outsider]) {
    const userId = actor.user.id;
    const familyId = randomUUID();
    const token = randomBytes(17).toString('base64url');
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(24).toString('base64url'),
      expirationTime: null, keys: { p256dh: webPush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') } };
    await prisma.refreshToken.create({ data: { userId, familyId, hash: randomUUID(), expiresAt: new Date(+now + 3_600_000) } });
    const android = await prisma.pushDevice.create({ data: { userId, familyId, identifierHash: digestRegistration(token),
      sealedIdentifier: sealRegistration(token, userId, familyId, key) } });
    const browser = await prisma.webPushSubscription.create({ data: { userId, familyId, endpointHash: digestRegistration(subscription.endpoint),
      sealedSubscription: sealWebSubscription(subscription, userId, familyId, key) } });
    devices.set(userId, { android, browser, token, subscription });
  }
  await prisma.conversationMember.updateMany({ where: { conversationId: room.id }, data: { lastReadAt: new Date(0) } });
  const setMode = (actor, settings) => prisma.user.update({ where: { id: actor.user.id }, data: { notificationSettings: settings } });
  await setMode(all, { groupPushMode: 'all' });
  await setMode(mention, { groupPushMode: 'mentions', notifyOnMention: true });
  await setMode(sender, { groupPushMode: 'all' });
  await setMode(outsider, { groupPushMode: 'all' });
  const memberOf = actor => prisma.conversationMember.findUniqueOrThrow({ where: { userId_conversationId: {
    userId: actor.user.id, conversationId: room.id,
  } } });
  const add = (content, extra = {}) => prisma.message.create({ data: {
    conversationId: room.id, senderId: sender.user.id, content, createdAt: now, ...extra,
  } });
  const queue = async message => { await queueGroupWake(prisma, message, now); await queueGroupBrowserWake(prisma, message, now); };
  const ids = actor => devices.get(actor.user.id);
  const pending = async () => ({
    android: new Set((await prisma.pushWake.findMany()).map(row => row.deviceId)),
    browser: new Set((await prisma.webPushWake.findMany()).map(row => row.deviceId)),
  });
  const expected = actors => ({ android: new Set(actors.map(actor => ids(actor).android.id)),
    browser: new Set(actors.map(actor => ids(actor).browser.id)) });
  return { sender, all, mention, silent, outsider, room, key, now, devices, memberOf, setMode, add, queue, pending, expected };
}

it('enqueues both real message routes only for explicitly opted-in members and sends generic provider wakes', async () => {
  const f = await fixture();
  flags.forEach(key => { env[key] = true; });
  // A direct-contact block must not inhibit shared-group communication.
  await prisma.directContactBlock.create({ data: { ownerId: f.all.user.id, peerId: f.sender.user.id } });
  await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${f.sender.token}`)
    .send({ conversationId: f.room.id, content: `Hello @${f.mention.user.username}` }).expect(201);
  await expect.poll(f.pending).toEqual(f.expected([f.all, f.mention]));
  const due = await prisma.pushWake.findMany();
  const webDue = await prisma.webPushWake.findMany();
  const workerTime = new Date(Math.max(+f.now, ...[...due, ...webDue].map(row => +row.retryAt)));
  expect([...due, ...webDue].every(row => +row.expiresAt > +workerTime)).toBe(true);
  const android = vi.fn(async () => ({ status: 'accepted' }));
  const browser = vi.fn(async () => ({ status: 'accepted' }));
  expect(await drainPushWakes(prisma, { key: f.key, now: () => workerTime, transport: { sendWake: android } })).toEqual({ accepted: 2 });
  expect(await drainBrowserWakes(prisma, { key: f.key, now: () => workerTime, transport: { sendWake: browser } })).toEqual({ accepted: 2 });
  expect(android.mock.calls).toHaveLength(2);
  expect(browser.mock.calls).toHaveLength(2);
  for (const actor of [f.all, f.mention]) {
    const registered = f.devices.get(actor.user.id);
    expect(android).toHaveBeenCalledWith(registered.token);
    expect(browser).toHaveBeenCalledWith(registered.subscription);
  }
});

it('does not wake old defaults, muted members, forwarded mentions or disabled mention preferences', async () => {
  const f = await fixture();
  await prisma.conversationMute.create({ data: { memberId: (await f.memberOf(f.all)).id } });
  await f.queue(await f.add('Ordinary group message'));
  expect(await f.pending()).toEqual(f.expected([]));
  await f.setMode(f.mention, { groupPushMode: 'mentions', notifyOnMention: false });
  await f.queue(await f.add(`Hello @${f.mention.user.username}`));
  expect(await f.pending()).toEqual(f.expected([]));
  await f.setMode(f.mention, { groupPushMode: 'mentions', notifyOnMention: true });
  const previous = await f.add('Original');
  await f.queue(await f.add(`Forwarded @${f.mention.user.username}`, { forwardedFromId: previous.id }));
  expect(await f.pending()).toEqual(f.expected([]));
  await f.queue(await f.add(`New mention @${f.mention.user.username}`));
  expect(await f.pending()).toEqual(f.expected([f.mention]));
});

it('rechecks live opt-in, edit and membership generation before either provider dispatch', async () => {
  const f = await fixture();
  const message = await f.add(`Hello @${f.mention.user.username}`);
  await f.queue(message);
  expect(await f.pending()).toEqual(f.expected([f.all, f.mention]));
  await f.setMode(f.all, { groupPushMode: 'none' });
  await prisma.message.update({ where: { id: message.id }, data: { content: 'Removed mention' } });
  const sendWake = vi.fn();
  const options = { key: f.key, now: () => f.now, transport: { sendWake } };
  expect(await drainPushWakes(prisma, options)).toEqual({ skipped: 2 });
  expect(await drainBrowserWakes(prisma, options)).toEqual({ skipped: 2 });
  expect(sendWake).not.toHaveBeenCalled();
  await f.setMode(f.all, { groupPushMode: 'all' });
  await f.queue(await f.add('New message'));
  expect(await f.pending()).toEqual(f.expected([f.all]));
  await prisma.conversationMember.update({ where: { id: (await f.memberOf(f.all)).id }, data: { joinedAt: new Date(+f.now + 100) } });
  expect(await drainPushWakes(prisma, options)).toEqual({ skipped: 1 });
  expect(await drainBrowserWakes(prisma, options)).toEqual({ skipped: 1 });
  expect(sendWake).not.toHaveBeenCalled();
});

it('accepts only explicit group modes and preserves the choice when old clients update other settings', async () => {
  const f = await fixture();
  const patch = data => request(app).patch('/api/v1/users/notifications')
    .set('Authorization', `Bearer ${f.silent.token}`).send(data);
  for (const invalid of ['yes', true, ['all'], null]) await patch({ groupPushMode: invalid }).expect(400);
  await patch({ groupPushMode: 'mentions' }).expect(200);
  await patch({ soundEnabled: false }).expect(200);
  const row = await prisma.user.findUniqueOrThrow({ where: { id: f.silent.user.id } });
  expect(row.notificationSettings).toMatchObject({ groupPushMode: 'mentions', soundEnabled: false });
  await patch({ groupPushMode: 'none' }).expect(200);
});
