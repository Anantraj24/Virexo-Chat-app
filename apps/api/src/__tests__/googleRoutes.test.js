import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, prisma, signupUser } from './testSetup.js';

const sdk = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock('../services/googleIdentity.js', () => ({ createGoogleIdentityVerifier: () => sdk.verify }));

const origin = 'http://localhost:5173';
const password = 'SyntheticPassword123!';
const original = { enabled: env.GOOGLE_SIGN_IN_ENABLED, native: env.GOOGLE_ANDROID_SIGN_IN_ENABLED, clientId: env.GOOGLE_CLIENT_ID };
beforeEach(async () => {
  await cleanCollections();
  await prisma.googleIdentityChallenge.deleteMany();
  env.GOOGLE_SIGN_IN_ENABLED = true;
  env.GOOGLE_ANDROID_SIGN_IN_ENABLED = false;
  env.GOOGLE_CLIENT_ID = '1234567-abcdefghijklmnop.apps.googleusercontent.com';
  sdk.verify.mockReset();
});
afterAll(async () => {
  env.GOOGLE_SIGN_IN_ENABLED = original.enabled;
  env.GOOGLE_ANDROID_SIGN_IN_ENABLED = original.native;
  env.GOOGLE_CLIENT_ID = original.clientId;
  await prisma.$disconnect();
});

function google(client, path) {
  return client.post(`/api/v1/auth/google/${path}`).set('Origin', origin);
}

describe('Google account linking and login HTTP flow', () => {
  it('only advertises Google when explicitly configured and rejects a request from an unrelated origin', async () => {
    env.GOOGLE_SIGN_IN_ENABLED = false;
    const initial = await request(app).get('/api/v1/auth/methods').expect(200);
    expect(initial.body.data).not.toHaveProperty('google');
    await google(request(app), 'login/challenge').expect(404);
    env.GOOGLE_SIGN_IN_ENABLED = true;
    const ready = await request(app).get('/api/v1/auth/methods').expect(200);
    expect(ready.body.data).toMatchObject({ google: true });
    const client = request(app);
    const response = await client.post('/api/v1/auth/google/login/challenge').set('Origin', 'https://unrelated.example.test');
    expect(response.status).not.toBe(200);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(await prisma.googleIdentityChallenge.count()).toBe(0);
  });

  it('requires password reauthentication to link, then signs in on a separate browser with a one-time proof', async () => {
    const username = 'google_' + randomUUID().slice(0, 8);
    const owner = await signupUser(username, `${username}@example.test`, password);
    expect(owner.response.status).toBe(201);
    const linkBrowser = request.agent(app);
    const loginBrowser = request.agent(app);
    const bearer = `Bearer ${owner.token}`;
    sdk.verify.mockResolvedValue({ subject: 'synthetic-linked-subject' });
    await google(request(app), 'link/challenge').expect(401);
    const link = await google(linkBrowser, 'link/challenge').set('Authorization', bearer).expect(200);
    const cookie = link.headers['set-cookie'][0];
    expect(cookie).toContain('virexoGoogleChallenge=');
    expect(cookie).toContain('HttpOnly');
    expect(link.body.data.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await google(linkBrowser, 'link/complete').set('Authorization', bearer).send({ credential: 'synthetic', password: 'incorrect' }).expect(401);
    expect(await prisma.googleIdentity.count()).toBe(0);

    const again = await google(linkBrowser, 'link/challenge').set('Authorization', bearer).expect(200);
    await google(linkBrowser, 'link/complete').set('Authorization', bearer).send({ credential: 'synthetic', password }).expect(200);
    expect(sdk.verify).toHaveBeenLastCalledWith('synthetic', again.body.data.nonce);
    const challenge = await google(loginBrowser, 'login/challenge').expect(200);
    await google(request(app), 'login/complete').send({ credential: 'synthetic' }).expect(401);
    const finished = await google(loginBrowser, 'login/complete').send({ credential: 'synthetic' }).expect(200);
    expect(sdk.verify).toHaveBeenLastCalledWith('synthetic', challenge.body.data.nonce);
    expect(finished.body.data.user.id).toBe(owner.user.id);
    expect(finished.headers['set-cookie'].join(';')).toContain('refreshToken=');
    const sessionToken = finished.body.data.accessToken;
    const profile = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${sessionToken}`).expect(200);
    expect(profile.body.data.user.id).toBe(owner.user.id);
    await google(loginBrowser, 'login/complete').send({ credential: 'synthetic' }).expect(401);
  });

  it('does not link by email or create a new local account during login', async () => {
    const username = 'nolink_' + randomUUID().slice(0, 8);
    await signupUser(username, `${username}@example.test`, password);
    sdk.verify.mockResolvedValue({ subject: 'never-linked', email: `${username}@example.test` });
    const browser = request.agent(app);
    await google(browser, 'login/challenge').expect(200);
    await google(browser, 'login/complete').send({ credential: 'synthetic' }).expect(401);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.googleIdentity.count()).toBe(0);
  });
});

describe('Disconnecting Google with password reauthentication', () => {
  it('requires an active session and the current password before disconnecting', async () => {
    const owner = await signupUser('unlink_owner', 'unlink-owner@example.test', password);
    const auth = (client) => client.set('Authorization', `Bearer ${owner.token}`);
    const path = '/api/v1/auth/google/link';
    await prisma.googleIdentity.create({ data: { userId: owner.user.id, subject: 'unlink-owner-google' } });
    const status = await auth(request(app).get(path)).expect(200);
    expect(status.body.data).toEqual({ linked: true });
    expect(status.headers['cache-control']).toBe('no-store');
    await request(app).delete(path).send({ password }).expect(401);
    await auth(request(app).delete(path)).send({ password: 'wrong' }).expect(401);
    await auth(request(app).delete(path)).send({ password: { invalid: true } }).expect(401);
    await prisma.refreshToken.deleteMany({ where: { userId: owner.user.id } });
    await auth(request(app).delete(path)).send({ password }).expect(401);
    expect(await prisma.googleIdentity.count({ where: { userId: owner.user.id } })).toBe(1);
  });

  it('clears owned linkage and outstanding challenge, even with Google disabled, and is idempotent', async () => {
    const owner = await signupUser('unlink_owner', 'unlink-owner@example.test', password);
    const other = await signupUser('unlink_other', 'unlink-other@example.test', password);
    const auth = (client) => client.set('Authorization', `Bearer ${owner.token}`);
    const browser = request.agent(app);
    await prisma.googleIdentity.createMany({ data: [
      { userId: owner.user.id, subject: 'unlink-owner-google' },
      { userId: other.user.id, subject: 'unlink-other-google' },
    ] });
    await auth(google(browser, 'link/challenge')).expect(200);
    expect(await prisma.googleIdentityChallenge.count({ where: { userId: owner.user.id } })).toBe(1);
    env.GOOGLE_SIGN_IN_ENABLED = false;
    const path = '/api/v1/auth/google/link';
    const result = await auth(browser.delete(path)).send({ password }).expect(200);
    expect(result.body.data).toEqual({ linked: false });
    expect(await prisma.googleIdentity.findUnique({ where: { userId: owner.user.id } })).toBeNull();
    expect(await prisma.googleIdentity.findUnique({ where: { userId: other.user.id } })).not.toBeNull();
    expect(await prisma.googleIdentityChallenge.count({ where: { userId: owner.user.id } })).toBe(0);
    expect((await auth(request(app).get(path)).expect(200)).body.data).toEqual({ linked: false });
    await auth(request(app).delete(path)).send({ password }).expect(200);
  });

  it('rejects new Google sign-in after disconnect while leaving the password and established session usable', async () => {
    const owner = await signupUser('unlink_login', 'unlink-login@example.test', password);
    const auth = (client) => client.set('Authorization', `Bearer ${owner.token}`);
    sdk.verify.mockResolvedValue({ subject: 'unlink-login-google' });
    await prisma.googleIdentity.create({ data: { userId: owner.user.id, subject: 'unlink-login-google' } });
    await auth(request(app).delete('/api/v1/auth/google/link')).send({ password }).expect(200);
    const fresh = request.agent(app);
    await google(fresh, 'login/challenge').expect(200);
    await google(fresh, 'login/complete').send({ credential: 'synthetic' }).expect(401);
    await request(app).post('/api/v1/auth/login').send({ identifier: owner.user.email, password }).expect(200);
    await auth(request(app).get('/api/v1/auth/me')).expect(200);
  });

  it('does not remove a Google-only identity if no working password can be demonstrated', async () => {
    const account = await signupUser('unlink_locked', 'unlink-locked@example.test', password);
    await prisma.googleIdentity.create({ data: { userId: account.user.id, subject: 'unlink-locked-google' } });
    await prisma.user.update({ where: { id: account.user.id }, data: { passwordHash: 'disabled-local-password' } });
    await request(app).delete('/api/v1/auth/google/link')
      .set('Authorization', `Bearer ${account.token}`).send({ password }).expect(401);
    expect(await prisma.googleIdentity.count({ where: { userId: account.user.id } })).toBe(1);
  });
});

describe('Android Google challenge protocol', () => {
  const native = (path) => request(app).post(`/api/v1/auth/google/android/${path}`);
  it('is separately opt-in, requires non-browser transport, and never accepts a browser challenge', async () => {
    await native('login/challenge').expect(404);
    expect((await request(app).get('/api/v1/auth/methods').expect(200)).body.data).not.toHaveProperty('googleAndroid');
    env.GOOGLE_ANDROID_SIGN_IN_ENABLED = true;
    expect((await request(app).get('/api/v1/auth/methods').expect(200)).body.data.googleAndroid).toBe(true);
    await native('login/challenge').set('Origin', origin).expect(400);
    await native('login/challenge').set('Sec-Fetch-Site', 'same-origin').expect(400);
    const browser = request.agent(app);
    const response = await google(browser, 'login/challenge').expect(200);
    const browserProof = response.headers['set-cookie'][0].split(';')[0].split('=')[1];
    await native('login/complete').send({ proof: browserProof, credential: 'synthetic' }).expect(401);
    const issued = await native('login/challenge').expect(200);
    expect(issued.headers['set-cookie']).toBeUndefined();
    expect(issued.headers['cache-control']).toBe('no-store');
    expect(issued.body.data.proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.body.data.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await google(request(app), 'login/complete').set('Cookie', `virexoGoogleChallenge=${issued.body.data.proof}`)
      .send({ credential: 'synthetic' }).expect(401);
    expect(sdk.verify).not.toHaveBeenCalled();
  });

  it('binds native link proof to account, requires password, supports one-use authenticated login', async () => {
    env.GOOGLE_ANDROID_SIGN_IN_ENABLED = true;
    sdk.verify.mockResolvedValue({ subject: 'native-synthetic-subject' });
    const owner = await signupUser('native_owner', 'native-owner@example.test', password);
    const other = await signupUser('native_other', 'native-other@example.test', password);
    const ownerAuth = `Bearer ${owner.token}`;
    const challenge = await native('link/challenge').set('Authorization', ownerAuth).expect(200);
    const { proof, nonce } = challenge.body.data;
    await native('link/complete').set('Authorization', `Bearer ${other.token}`)
      .send({ proof, credential: 'synthetic', password }).expect(401);
    await native('link/complete').set('Authorization', ownerAuth)
      .send({ proof, credential: 'synthetic', password: 'wrong' }).expect(401);
    expect(await prisma.googleIdentity.count()).toBe(0);
    const fresh = await native('link/challenge').set('Authorization', ownerAuth).expect(200);
    await native('link/complete').set('Authorization', ownerAuth)
      .send({ proof: fresh.body.data.proof, credential: 'synthetic', password }).expect(200);
    expect(sdk.verify).toHaveBeenCalledWith('synthetic', nonce);
    const login = await native('login/challenge').expect(200);
    const complete = await native('login/complete').send({ proof: login.body.data.proof, credential: 'synthetic' }).expect(200);
    expect(sdk.verify).toHaveBeenLastCalledWith('synthetic', login.body.data.nonce);
    expect(complete.body.data.user.id).toBe(owner.user.id);
    expect(complete.headers['set-cookie'].join(';')).toContain('refreshToken=');
    await native('login/complete').send({ proof: login.body.data.proof, credential: 'synthetic' }).expect(401);
    await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${complete.body.data.accessToken}`).expect(200);
  });
});
