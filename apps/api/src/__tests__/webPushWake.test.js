import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import * as webPush from 'web-push';
import app from '../app.js';
import { env } from '../config/env.js';
import { digestRegistration, sealWebSubscription } from '../services/push/sealedRegistration.js';
import { drainBrowserWakes, queueDirectBrowserWake } from '../services/push/pushWakeQueue.js';
import { createWebPushTransport } from '../services/push/webPushTransport.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const flags = [env.WEB_PUSH_REGISTRATION_ENABLED, env.WEB_PUSH_WAKE_QUEUE_ENABLED];
const sample = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(24).toString('base64url'),
  expirationTime: null, keys: { p256dh: webPush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
});

beforeEach(async () => {
  await cleanCollections();
  env.WEB_PUSH_REGISTRATION_ENABLED = false;
  env.WEB_PUSH_WAKE_QUEUE_ENABLED = false;
});
afterAll(async () => {
  [env.WEB_PUSH_REGISTRATION_ENABLED, env.WEB_PUSH_WAKE_QUEUE_ENABLED] = flags;
  await prisma.$disconnect();
});

async function fixture() {
  const [owner, member] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id }, { userId: member.user.id }], 'direct');
  const key = randomBytes(32);
  const now = new Date(Date.now() + 2_000);
  const subscribe = async (account, browserExpiresAt = null) => {
    const familyId = randomUUID();
    const subscription = { ...sample(), expirationTime: browserExpiresAt?.getTime() ?? null };
    await prisma.refreshToken.create({ data: { userId: account.user.id, familyId, hash: randomUUID(), expiresAt: new Date(now.getTime() + 3_600_000) } });
    const device = await prisma.webPushSubscription.create({ data: {
      userId: account.user.id, familyId, expiresAt: browserExpiresAt, endpointHash: digestRegistration(subscription.endpoint),
      sealedSubscription: sealWebSubscription(subscription, account.user.id, familyId, key),
    } });
    return { device, subscription };
  };
  const { device, subscription } = await subscribe(member);
  return { owner, member, room, device, key, subscription, now, subscribe, addMessage: () => prisma.message.create({ data: {
    conversationId: room.id, senderId: owner.user.id, content: 'Synthetic message, never sent to the browser push provider.', createdAt: now,
  } }) };
}

it('committed direct sends enqueue only eligible browser registrations, without sending Android wake jobs', async () => {
  const f = await fixture();
  const outsider = await createTestUser();
  await f.subscribe(outsider);
  await f.subscribe(f.owner);
  await f.subscribe(f.member, new Date(f.now.getTime() - 60_000));
  env.WEB_PUSH_REGISTRATION_ENABLED = true;
  env.WEB_PUSH_WAKE_QUEUE_ENABLED = true;
  await prisma.conversationMember.updateMany({ where: { userId: f.member.user.id }, data: { lastReadAt: new Date(0) } });
  await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${f.owner.token}`)
    .send({ conversationId: f.room.id, content: 'Test browser wake' }).expect(201);
  await expect.poll(() => prisma.webPushWake.count()).toBe(1);
  expect(await prisma.pushWake.count()).toBe(0);
  const sendWake = vi.fn(async () => ({ status: 'accepted' }));
  const due = await prisma.webPushWake.findFirstOrThrow();
  const workerTime = new Date(Math.max(+f.now, +due.retryAt));
  expect(workerTime < due.expiresAt).toBe(true);
  const options = { key: f.key, now: () => workerTime, transport: { sendWake } };
  const results = await Promise.all([drainBrowserWakes(prisma, options), drainBrowserWakes(prisma, options)]);
  expect(results.reduce((sum, result) => sum + (result.accepted ?? 0), 0)).toBe(1);
  expect(sendWake.mock.calls).toEqual([[f.subscription]]);
  expect(await prisma.webPushWake.count()).toBe(0);
});

it('skips an expired registration after claim and preserves the unrelated login', async () => {
  const f = await fixture();
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(1);
  await prisma.webPushSubscription.update({ where: { id: f.device.id }, data: { expiresAt: f.now } });
  const sendWake = vi.fn();
  expect(await drainBrowserWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake } })).toEqual({ skipped: 1 });
  expect(sendWake).not.toHaveBeenCalled();
  expect(await prisma.webPushWake.count()).toBe(0);
});

it('honors disabled desktop notifications before enqueue and after a pending wake', async () => {
  const f = await fixture();
  await prisma.user.update({ where: { id: f.member.user.id }, data: { notificationSettings: { desktopNotifications: false } } });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(0);

  await prisma.user.update({ where: { id: f.member.user.id }, data: { notificationSettings: { desktopNotifications: true } } });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(1);

  // A revoked preference must invalidate an already-persisted wake without deleting registration.
  await prisma.user.update({ where: { id: f.member.user.id }, data: { notificationSettings: { desktopNotifications: false } } });
  const sendWake = vi.fn();
  expect(await drainBrowserWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake } })).toEqual({ skipped: 1 });
  expect(sendWake).not.toHaveBeenCalled();
  expect(await prisma.webPushWake.count()).toBe(0);
  expect(await prisma.webPushSubscription.count()).toBe(1);
});

it('skips invalid and legacy disabled desktop preferences before enqueue', async () => {
  const f = await fixture();
  for (const notificationSettings of ['invalid JSON', '{"desktopNotifications":false}', false, { desktopNotifications: 'false' }]) {
    await prisma.user.update({ where: { id: f.member.user.id }, data: { notificationSettings } });
    await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
    expect(await prisma.webPushWake.count()).toBe(0);
  }
  await prisma.user.update({ where: { id: f.member.user.id }, data: { notificationSettings: {} } });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(1);
  expect(await prisma.pushWake.count()).toBe(0);
});

it('uses the standard provider envelope with a generic encrypted payload and no outbound request', async () => {
  const subscription = sample();
  const vapid = { subject: 'mailto:push@example.test', ...webPush.generateVAPIDKeys() };
  const sendNotification = vi.fn(async (value, data, options) => {
    expect(JSON.parse(data)).toEqual({ kind: 'sync_messages' });
    const details = webPush.generateRequestDetails(value, data, options);
    expect(details.endpoint).toBe(subscription.endpoint);
    expect(details.headers['Content-Encoding']).toBe('aes128gcm');
    expect(details.body.includes('sync_messages')).toBe(false);
    return { statusCode: 201 };
  });
  const transport = createWebPushTransport(vapid, { sendNotification });
  expect(await transport.sendWake({ ...subscription, endpoint: 'https://example.test/unknown' })).toEqual({ status: 'invalid_registration' });
  expect(sendNotification).not.toHaveBeenCalled();
  expect(await transport.sendWake(subscription)).toEqual({ status: 'accepted' });
  expect(sendNotification).toHaveBeenCalledOnce();
  for (const [statusCode, status] of [[302, 'rejected'], [410, 'unregistered'], [403, 'credentials_unavailable'], [429, 'retryable']]) {
    sendNotification.mockRejectedValueOnce({ statusCode, body: 'Sensitive provider response that is not returned' });
    expect(await transport.sendWake(subscription)).toEqual({ status });
  }
});

it('honors the recipient conversation mute before enqueue and again before browser dispatch', async () => {
  const f = await fixture();
  const member = await prisma.conversationMember.findUniqueOrThrow({ where: { userId_conversationId: {
    userId: f.member.user.id, conversationId: f.room.id,
  } } });
  await prisma.conversationMute.create({ data: { memberId: member.id } });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(0);
  await prisma.conversationMute.delete({ where: { memberId: member.id } });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(1);
  await prisma.conversationMute.create({ data: { memberId: member.id } });
  const sendWake = vi.fn();
  expect(await drainBrowserWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake } })).toEqual({ skipped: 1 });
  expect(sendWake).not.toHaveBeenCalled();
  expect(await prisma.webPushWake.count()).toBe(0);
  expect(await prisma.webPushSubscription.count()).toBe(1);
});

it('skips pending and later browser wakes on either direct block without removing its subscription', async () => {
  const f = await fixture();
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(1);
  await request(app).put(`/api/v1/users/${f.member.user.id}/block`).set('Authorization', `Bearer ${f.owner.token}`).send({ blocked: true }).expect(200);
  const sendWake = vi.fn();
  expect(await drainBrowserWakes(prisma, { key: f.key, now: () => f.now, transport: { sendWake } })).toEqual({ skipped: 1 });
  await queueDirectBrowserWake(prisma, await f.addMessage(), f.now);
  expect(await prisma.webPushWake.count()).toBe(0);
  expect(await prisma.webPushSubscription.count()).toBe(1);
  expect(sendWake).not.toHaveBeenCalled();
});

it('bounds call wake TTL and encrypts only the generic call sync kind', async () => {
  const subscription = sample();
  const vapid = { subject: 'mailto:push@example.test', ...webPush.generateVAPIDKeys() };
  const sendNotification = vi.fn(async (value, data, options) => {
    expect(data).toBe(JSON.stringify({kind:'sync_calls'}));
    expect(options.TTL).toBe(15);
    expect(webPush.generateRequestDetails(value,data,options).headers['Content-Encoding']).toBe('aes128gcm');
    return {statusCode:201};
  });
  const adapter = createWebPushTransport(vapid,{sendNotification});
  expect(await adapter.sendCallWake(subscription,31)).toEqual({status:'rejected'});
  expect(await adapter.sendCallWake(subscription,15)).toEqual({status:'accepted'});
  expect(sendNotification).toHaveBeenCalledOnce();
});
