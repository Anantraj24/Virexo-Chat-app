import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { openRegistration, openWebSubscription, parseRegistryKey } from '../services/push/sealedRegistration.js';
import { generateAccessToken } from '../utils/token.js';
import { cleanCollections, createTestUser, prisma, signupUser } from './testSetup.js';

const saved = [env.WEB_PUSH_REGISTRATION_ENABLED, env.WEB_PUSH_REGISTRY_KEY, env.WEB_PUSH_VAPID_PUBLIC_KEY];
const curvePublic = () => createECDH('prime256v1').generateKeys().toString('base64url');
const fixtureSubscription = () => ({
  endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomBytes(24).toString('base64url'),
  expirationTime: null,
  keys: { p256dh: curvePublic(), auth: randomBytes(16).toString('base64url') },
});
const path = '/api/v1/push/web/current';
const api = (actor, verb) => request(app)[verb](path).set('Authorization', `Bearer ${actor.token}`);
const enroll = (actor, value) => api(actor, 'put').send(value);

beforeEach(async () => {
  await cleanCollections();
  env.WEB_PUSH_REGISTRATION_ENABLED = true;
  env.WEB_PUSH_REGISTRY_KEY = randomBytes(32).toString('base64');
  env.WEB_PUSH_VAPID_PUBLIC_KEY = curvePublic();
});
afterAll(async () => {
  [env.WEB_PUSH_REGISTRATION_ENABLED, env.WEB_PUSH_REGISTRY_KEY, env.WEB_PUSH_VAPID_PUBLIC_KEY] = saved;
  await prisma.$disconnect();
});

async function login(user) {
  const familyId = randomUUID();
  await prisma.refreshToken.create({ data: { userId: user.id, familyId, hash: randomUUID(), expiresAt: new Date(Date.now() + 120_000) } });
  return { user, familyId, token: generateAccessToken(user, familyId) };
}

it('requires opt-in, live session proof, safe configuration and a supported subscription', async () => {
  const account = await createTestUser();
  const actor = await login(account.user);
  const subscription = fixtureSubscription();
  env.WEB_PUSH_REGISTRATION_ENABLED = false;
  await enroll(actor, subscription).expect(404);
  env.WEB_PUSH_REGISTRATION_ENABLED = true;
  await enroll(account, subscription).expect(401);
  await enroll(actor, { ...subscription, endpoint: 'https://other.example.test/fcm/send/not-supported' }).expect(400);
  await enroll(actor, { ...subscription, expirationTime: Date.now() - 1000 }).expect(400);
  const invalid = Buffer.alloc(65); invalid[0] = 4;
  await enroll(actor, { ...subscription, keys: { ...subscription.keys, p256dh: invalid.toString('base64url') } }).expect(400);
  await enroll(actor, { ...subscription, expirationTime: Number.MAX_SAFE_INTEGER }).expect(400);
  env.WEB_PUSH_VAPID_PUBLIC_KEY = 'missing';
  await enroll(actor, subscription).expect(503);
  expect(await prisma.webPushSubscription.count()).toBe(0);
});

it('stores a sealed subscription isolated across sessions and never echoes the endpoint or keys', async () => {
  const account = await createTestUser();
  const [actor, sibling] = await Promise.all([login(account.user), login(account.user)]);
  const subscription = fixtureSubscription();
  expect((await enroll(actor, subscription).expect(200).expect('Cache-Control', 'private, no-store')).body.data).toEqual({ enabled: true });
  const read = await api(actor, 'get').expect(200);
  expect(read.body.data).toEqual({ enabled: true, publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY });
  expect(JSON.stringify(read.body)).not.toContain(subscription.endpoint);
  expect((await api(sibling, 'get').expect(200)).body.data.enabled).toBe(false);
  const row = await prisma.webPushSubscription.findFirstOrThrow();
  const key = parseRegistryKey(env.WEB_PUSH_REGISTRY_KEY);
  expect(Buffer.from(row.sealedSubscription).includes(Buffer.from(subscription.endpoint))).toBe(false);
  expect(openWebSubscription(row.sealedSubscription, actor.user.id, actor.familyId, key)).toEqual(subscription);
  expect(() => openWebSubscription(row.sealedSubscription, actor.user.id, sibling.familyId, key)).toThrow();
  expect(() => openRegistration(row.sealedSubscription, actor.user.id, actor.familyId, key)).toThrow();
  await api(actor, 'delete').expect(204);
  expect(await prisma.webPushSubscription.count()).toBe(0);
});

it('cannot assign the same endpoint to distinct accounts, including concurrent registration', async () => {
  const accounts = await Promise.all([createTestUser(), createTestUser()]);
  const [a, b] = await Promise.all(accounts.map(({ user }) => login(user)));
  const subscription = fixtureSubscription();
  const requests = await Promise.all([enroll(a, subscription), enroll(b, subscription)]);
  expect(requests.map((r) => r.status).sort()).toEqual([200, 409]);
  const [owner, other] = requests[0].status === 200 ? [a, b] : [b, a];
  await api(other, 'delete').expect(204);
  expect((await api(owner, 'get').expect(200)).body.data.enabled).toBe(true);
  await prisma.refreshToken.deleteMany({ where: { userId: owner.user.id, familyId: owner.familyId } });
  await enroll(owner, subscription).expect(401);
});

it('actual logout clears only the signed-out web subscription family', async () => {
  const signed = await signupUser('browserpushlogout', 'browserpushlogout@example.test');
  expect(signed.response.status).toBe(201);
  const sibling = await login(signed.user);
  await enroll(signed, fixtureSubscription()).expect(200);
  await enroll(sibling, fixtureSubscription()).expect(200);
  await request(app).post('/api/v1/auth/logout').set('Cookie', signed.cookies).expect(200);
  await api(signed, 'get').expect(401);
  expect((await api(sibling, 'get').expect(200)).body.data.enabled).toBe(true);
  expect(await prisma.webPushSubscription.count()).toBe(1);
});
