import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';
import { sendEmail } from '../services/email/brevoAdapter.js';

vi.mock('../services/email/brevoAdapter.js', () => ({ sendEmail: vi.fn() }));

const mailEnvironment = {
  EMAIL_OTP_ENABLED: true,
  EMAIL_OTP_SECRET: 'synthetic-test-only-email-code-secret-123',
  EMAIL_PROVIDER: 'brevo',
  BREVO_API_KEY: 'test-mailbox-no-network',
};
const priorEnvironment = Object.fromEntries(Object.keys(mailEnvironment).map((key) => [key, env[key]]));

beforeEach(async () => {
  Object.assign(env, mailEnvironment);
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
  await cleanCollections();
});

afterAll(async () => {
  Object.assign(env, priorEnvironment);
  await prisma.$disconnect();
});

const issue = (email) => request(app).post('/api/v1/auth/email-code/request').send({ email });
const verify = (email, code) => request(app).post('/api/v1/auth/email-code/verify').send({ email, code });

async function testAccount() {
  const { user } = await createTestUser({ isEmailVerified: true });
  return user;
}

async function issuedCode(email) {
  await issue(email).expect(202);
  await vi.waitFor(() => expect(sendEmail).toHaveBeenCalled());
  const last = sendEmail.mock.calls.at(-1)[0];
  expect(last.to).toBe(email);
  expect(last.privateDelivery).toBe(true);
  const code = last.text.match(/\b[0-9]{6}\b/)?.[0];
  expect(code).toBeDefined();
  return code;
}

describe('Email-code sign-in with an isolated mailbox', () => {
  it('reports provider capability without exposing configuration or caching the response', async () => {
    const methods = () => request(app).get('/api/v1/auth/methods').expect(200).expect('Cache-Control', 'no-store');
    expect((await methods()).body.data).toEqual({ emailCode: true });
    env.EMAIL_OTP_ENABLED = false;
    expect((await methods()).body.data).toEqual({ emailCode: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does not activate with the existing console email adapter', async () => {
    env.EMAIL_PROVIDER = 'console';
    const user = await testAccount();
    await issue(user.email).expect(503);
    await verify(user.email, '123456').expect(503);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(await prisma.emailLoginChallenge.count()).toBe(0);
  });

  it('returns the same acknowledgement for known and unknown addresses and throttles resends', async () => {
    const user = await testAccount();
    const [a, b] = await Promise.all([issue(user.email), issue(user.email)]);
    const unknown = await issue('absent-address@example.test').expect(202);
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(a.body.data).toEqual(b.body.data);
    expect(a.body.data).toEqual(unknown.body.data);
    const row = await prisma.emailLoginChallenge.findUnique({ where: { userId: user.id } });
    const clearCode = sendEmail.mock.calls[0][0].text.match(/\b[0-9]{6}\b/)[0];
    expect(row.codeDigest).not.toBe(clearCode);
    expect(row.codeDigest).toHaveLength(64);
  });

  it('consumes a code exactly once even with concurrent verification and issues a working session', async () => {
    const user = await testAccount();
    const code = await issuedCode(user.email);
    const results = await Promise.all([verify(user.email, code), verify(user.email, code)]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 401]);
    const success = results.find((response) => response.status === 200);
    expect(success.body.data.user.id).toBe(user.id);
    expect(success.body.data.user).not.toHaveProperty('passwordHash');
    expect(success.headers['set-cookie'][0]).toContain('HttpOnly');
    expect(success.headers['cache-control']).toBe('no-store');
    await request(app).get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${success.body.data.accessToken}`).expect(200);
    await request(app).post('/api/v1/auth/refresh')
      .set('Cookie', success.headers['set-cookie']).expect(200);
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(1);
  });

  it('rejects an expired challenge', async () => {
    const user = await testAccount();
    const code = await issuedCode(user.email);
    await prisma.emailLoginChallenge.update({
      where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await verify(user.email, code).expect(401);
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('rejects even a correct code after five unsuccessful attempts', async () => {
    const user = await testAccount();
    const code = await issuedCode(user.email);
    const wrongCode = code === '123456' ? '654321' : '123456';
    for (let attempt = 0; attempt < 5; attempt++) await verify(user.email, wrongCode).expect(401);
    await verify(user.email, code).expect(401);
    const row = await prisma.emailLoginChallenge.findUnique({ where: { userId: user.id } });
    expect(row.attempts).toBe(5);
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });

  it('does not deliver a code to an unverified account and invalidates one after a password change', async () => {
    const { user: unverified } = await createTestUser({ isEmailVerified: false });
    await issue(unverified.email).expect(202);
    expect(sendEmail).not.toHaveBeenCalled();
    const verified = await testAccount();
    const code = await issuedCode(verified.email);
    await prisma.user.update({ where: { id: verified.id }, data: { passwordHash: 'test-password-changed' } });
    await verify(verified.email, code).expect(401);
  });
});
