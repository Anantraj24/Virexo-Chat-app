import { randomBytes, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { openRegistration, parseRegistryKey } from '../services/push/sealedRegistration.js';
import { generateAccessToken } from '../utils/token.js';
import { cleanCollections, createTestUser, prisma, signupUser } from './testSetup.js';

const flags = [env.PUSH_DEVICE_REGISTRATION_ENABLED, env.PUSH_REGISTRY_KEY];
const path = '/api/v1/push/devices/current';
const fcmId = () => randomBytes(17).toString('base64url');
beforeEach(async () => {
  await cleanCollections();
  env.PUSH_DEVICE_REGISTRATION_ENABLED = true;
  env.PUSH_REGISTRY_KEY = randomBytes(32).toString('base64');
});
afterAll(async () => {
  [env.PUSH_DEVICE_REGISTRATION_ENABLED, env.PUSH_REGISTRY_KEY] = flags;
  await prisma.$disconnect();
});

async function signIn(user) {
  const familyId = randomUUID();
  await prisma.refreshToken.create({
    data: { userId: user.id, familyId, hash: randomUUID(), expiresAt: new Date(Date.now() + 120_000) },
  });
  return { user, familyId, token: generateAccessToken(user, familyId) };
}
const as = (actor, method) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
const enroll = (actor, installationId) => as(actor, 'put').send({ installationId });

it('conceals the disabled registry and refuses unbound sessions or missing key configuration', async () => {
  const created = await createTestUser();
  const actor = await signIn(created.user);
  env.PUSH_DEVICE_REGISTRATION_ENABLED = false;
  await enroll(actor, fcmId()).expect(404);
  env.PUSH_DEVICE_REGISTRATION_ENABLED = true;
  await enroll(created, fcmId()).expect(401);
  const key = env.PUSH_REGISTRY_KEY;
  env.PUSH_REGISTRY_KEY = 'not-an-encryption-key';
  await enroll(actor, fcmId()).expect(503);
  env.PUSH_REGISTRY_KEY = key;
  await enroll(actor, 'invalid').expect(400);
  expect(await prisma.pushDevice.count()).toBe(0);
});

it('stores only an opaque sealed identifier tied to the owning login and does not return it', async () => {
  const created = await createTestUser();
  const actor = await signIn(created.user);
  const nextLogin = await signIn(created.user);
  const installation = fcmId();
  const result = await enroll(actor, installation).expect(200).expect('Cache-Control', 'private, no-store');
  expect(result.body.data).toEqual({ registered: true });
  expect(JSON.stringify(result.body)).not.toContain(installation);
  const row = await prisma.pushDevice.findFirstOrThrow();
  const bytes = Buffer.from(row.sealedIdentifier);
  expect(bytes.includes(Buffer.from(installation))).toBe(false);
  const key = parseRegistryKey(env.PUSH_REGISTRY_KEY);
  expect(openRegistration(bytes, actor.user.id, actor.familyId, key)).toBe(installation);
  expect(() => openRegistration(bytes, actor.user.id, nextLogin.familyId, key)).toThrow();
  const other = await as(nextLogin, 'get').expect(200);
  expect(other.body.data.registered).toBe(false);
  const replacement = fcmId();
  await enroll(actor, replacement).expect(200);
  expect(await prisma.pushDevice.count()).toBe(1);
  const updated = await prisma.pushDevice.findFirstOrThrow();
  expect(openRegistration(updated.sealedIdentifier, actor.user.id, actor.familyId, key)).toBe(replacement);
});

it('does not transfer an installation across accounts and revokes only the active login', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const [owner, other, secondLogin] = await Promise.all([signIn(a.user), signIn(b.user), signIn(a.user)]);
  const original = fcmId();
  await enroll(owner, original).expect(200);
  await enroll(other, original).expect(409);
  await enroll(secondLogin, fcmId()).expect(200);
  await as(other, 'delete').expect(204);
  expect(await prisma.pushDevice.count()).toBe(2);
  await as(owner, 'delete').expect(204);
  expect((await as(owner, 'get').expect(200)).body.data.registered).toBe(false);
  expect((await as(secondLogin, 'get').expect(200)).body.data.registered).toBe(true);
  await enroll(other, original).expect(200);
});

it('allows only one owner in a simultaneous registration and rejects a revoked session', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const actors = await Promise.all([signIn(a.user), signIn(b.user)]);
  const id = fcmId();
  const attempts = await Promise.all(actors.map((actor) => enroll(actor, id)));
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
  expect(await prisma.pushDevice.count()).toBe(1);
  const winner = attempts[0].status === 200 ? actors[0] : actors[1];
  await prisma.refreshToken.deleteMany({ where: { userId: winner.user.id, familyId: winner.familyId } });
  await enroll(winner, id).expect(401);
  await as(winner, 'get').expect(401);
});

it('cleans up the signed-out family through real logout without clearing the other login', async () => {
  const signed = await signupUser('push_logout_fixture', 'push_logout@example.test');
  expect(signed.response.status).toBe(201);
  const sibling = await signIn(signed.user);
  const identification = fcmId();
  await enroll(signed, identification).expect(200);
  await enroll(sibling, fcmId()).expect(200);
  await request(app).post('/api/v1/auth/logout').set('Cookie', signed.cookies).expect(200);
  expect(await prisma.pushDevice.count({ where: { userId: signed.user.id } })).toBe(1);
  expect((await as(sibling, 'get').expect(200)).body.data.registered).toBe(true);
  await as(signed, 'get').expect(401);
});
