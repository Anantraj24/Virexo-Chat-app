import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { sendEmail } from '../services/email/brevoAdapter.js';
import { sendPasswordResetEmail } from '../services/emailService.js';
import { issuePasswordReset, deliverPasswordReset } from '../services/passwordRecoveryService.js';
import { cleanCollections, prisma, signupUser } from './testSetup.js';
import { hashToken } from '../utils/token.js';

vi.mock('../services/email/brevoAdapter.js', () => ({ sendEmail: vi.fn() }));

const settings = {
  EMAIL_PROVIDER: 'brevo',
  BREVO_API_KEY: 'synthetic-mailbox-no-network',
  CLIENT_URL: 'https://web.example.test/, https://other.example.test',
};
const original = Object.fromEntries(Object.keys(settings).map(key => [key, env[key]]));
const password = 'SyntheticPassword123!';
const nextPassword = 'NewSyntheticPassword456!';
const forgot = email => request(app).post('/api/v1/auth/forgot-password').send({ email });
const reset = (token, password) => request(app).post('/api/v1/auth/reset-password').send({ token, password });
const stableResponse = (body) => {
  expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  const payload = { ...body };
  delete payload.timestamp;
  return payload;
};
const resetMessages = () => sendEmail.mock.calls.map(([message]) => message).filter(message => message.subject === 'Reset your Virexo password');

beforeEach(async () => {
  Object.assign(env, settings);
  sendEmail.mockReset();
  sendEmail.mockResolvedValue({ success: true });
  await cleanCollections();
});
afterAll(async () => {
  Object.assign(env, original);
  await prisma.$disconnect();
});

async function captureToken() {
  await vi.waitFor(() => expect(resetMessages()).toHaveLength(1));
  const message = resetMessages()[0];
  expect(message.privateDelivery).toBe(true);
  const url = new URL(message.text.match(/https:\/\/\S+\/reset-password\?token=[a-f0-9]+/)[0]);
  expect(url.origin).toBe('https://web.example.test');
  expect(url.pathname).toBe('/reset-password');
  return url.searchParams.get('token');
}

describe('Password recovery with a synthetic mailbox and disposable database', () => {
  it('uses a canonical configured origin and throttles replayed requests without revealing eligibility', async () => {
    const owner = await signupUser('recover_owner', 'recover-owner@example.test', password);

    const [known, duplicate, unknown] = await Promise.all([
      forgot(owner.user.email), forgot(owner.user.email), forgot('unknown@example.test'),
    ]);
    expect(known.status).toBe(200);
    expect(duplicate.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(stableResponse(known.body)).toEqual(stableResponse(unknown.body));
    expect(stableResponse(duplicate.body)).toEqual(stableResponse(unknown.body));
    expect(known.headers['cache-control']).toBe('no-store');
    const token = await captureToken();
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } });
    expect(stored.passwordResetToken).toBe(hashToken(token));
    expect(stored.passwordResetToken).not.toBe(token);
    expect(resetMessages()).toHaveLength(1);

  });

  it('consumes one received token once and signs out only the recovered account', async () => {
    const owner = await signupUser('reset_owner', 'reset-owner@example.test', password);
    const peer = await signupUser('reset_peer', 'reset-peer@example.test', password);
    const secondDevice = await request(app).post('/api/v1/auth/login').send({ identifier: owner.user.email, password }).expect(200);
    const otherToken = secondDevice.body.data.accessToken;
    await forgot(owner.user.email).expect(200);
    const token = await captureToken();
    const results = await Promise.all([reset(token, nextPassword), reset(token, nextPassword)]);
    expect(results.map(res => res.status).sort()).toEqual([200, 400]);
    expect(results.find(res => res.status === 400).body.error.code).toBe('INVALID_RESET_TOKEN');
    await reset(token, password).expect(400);
    for (const accessToken of [owner.token, otherToken]) {
      await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
    }
    await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${peer.token}`).expect(200);
  });

  it('accepts the new password and rejects the old password after recovery', async () => {
    const owner = await signupUser('reset_password', 'reset-password@example.test', password);
    await forgot(owner.user.email).expect(200);
    const token = await captureToken();
    await reset(token, nextPassword).expect(200);
    await request(app).post('/api/v1/auth/login').send({ identifier: owner.user.email, password }).expect(401);
    await request(app).post('/api/v1/auth/login').send({ identifier: owner.user.email, password: nextPassword }).expect(200);
  });

  it('clears only the failed delivery token and returns a generic response', async () => {
    const owner = await signupUser('recover_failure', 'recover-failure@example.test', password);
    sendEmail.mockRejectedValueOnce(new Error('Synthetic private provider failure'));
    const response = await forgot(owner.user.email).expect(200);
    expect(stableResponse(response.body)).toEqual(stableResponse((await forgot('missing@example.test').expect(200)).body));
    await captureToken();
    await vi.waitFor(async () => {
      expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordResetToken).toBeNull();
    });
  });

  it('does not clear a replacement token if an older provider delivery fails late', async () => {
    const owner = await signupUser('recover_late', 'recover-late@example.test', password);
    let rejectDelivery;
    sendEmail.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectDelivery = reject; }));
    const delivery = await issuePasswordReset(owner.user.email);
    const pending = deliverPasswordReset(delivery);
    await captureToken();
    await prisma.user.update({ where: { id: owner.user.id }, data: {
      passwordResetExpires: new Date(Date.now() + 60_000),
    } });
    const replacement = await issuePasswordReset(owner.user.email);
    expect(replacement.hashedToken).not.toBe(delivery.hashedToken);
    rejectDelivery(new Error('synthetic timeout'));
    await pending;
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordResetToken).toBe(replacement.hashedToken);
  });

  it('does not issue or consume a reset credential for a suspended account', async () => {
    const owner = await signupUser('recover_suspended', 'recover-suspended@example.test', password);
    const token = randomBytes(32).toString('hex');
    await prisma.user.update({ where: { id: owner.user.id }, data: {
      accountStatus: 'suspended', passwordResetToken: hashToken(token), passwordResetExpires: new Date(Date.now() + 60_000),
    } });
    await forgot(owner.user.email).expect(200);
    expect(resetMessages()).toHaveLength(0);
    await reset(token, nextPassword).expect(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordResetToken).toBe(hashToken(token));
  });

  it('refuses non-origin account email configuration rather than sending a broken link', async () => {
    env.CLIENT_URL = 'https://web.example.test/embedded';
    const result = await sendPasswordResetEmail('example@example.test', 'test', 'synthetic');
    expect(result).toEqual({ success: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('does not mint a credential if production is configured for console delivery', async () => {
    const owner = await signupUser('recover_console', 'recover-console@example.test', password);
    const initial = env.isProduction;
    try {
      env.isProduction = true;
      env.EMAIL_PROVIDER = 'console';
      expect(await issuePasswordReset(owner.user.email)).toBeNull();
      expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).passwordResetToken).toBeNull();
    } finally {
      env.isProduction = initial;
    }
  });


  it('returns an actionable failure for a signed-in verification resend when the provider rejects it', async () => {
    const owner = await signupUser('verify_failure', 'verify-failure@example.test', password);
    await prisma.user.update({ where: { id: owner.user.id }, data: { lastVerificationSentAt: new Date(Date.now() - 120_000) } });
    sendEmail.mockRejectedValueOnce(new Error('synthetic provider failure'));
    const response = await request(app).post('/api/v1/auth/resend-verification')
      .set('Authorization', `Bearer ${owner.token}`).expect(503);
    expect(response.body.error.code).toBe('VERIFICATION_EMAIL_UNAVAILABLE');
  });

});
