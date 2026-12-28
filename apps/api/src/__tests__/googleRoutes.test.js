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
const original = { enabled: env.GOOGLE_SIGN_IN_ENABLED, clientId: env.GOOGLE_CLIENT_ID };
beforeEach(async () => {
  await cleanCollections();
  await prisma.googleIdentityChallenge.deleteMany();
  env.GOOGLE_SIGN_IN_ENABLED = true;
  env.GOOGLE_CLIENT_ID = '1234567-abcdefghijklmnop.apps.googleusercontent.com';
  sdk.verify.mockReset();
});
afterAll(async () => {
  env.GOOGLE_SIGN_IN_ENABLED = original.enabled;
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
