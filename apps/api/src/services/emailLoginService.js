import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { generateRefreshToken } from '../utils/token.js';
import { storeRefreshSession, withAccountSessionLock } from './refreshSessionService.js';
import { sendEmail } from './email/brevoAdapter.js';

const codeLifetimeMs = 10 * 60 * 1000;
const resendCooldownMs = 60 * 1000;
const attemptLimit = 5;
const dayMs = 24 * 60 * 60 * 1000;

export function emailLoginAvailable() {
  return env.EMAIL_OTP_ENABLED && env.EMAIL_OTP_SECRET.length >= 32 &&
    env.EMAIL_OTP_SECRET !== env.JWT_ACCESS_SECRET && env.EMAIL_OTP_SECRET !== env.JWT_REFRESH_SECRET &&
    env.EMAIL_PROVIDER === 'brevo' && Boolean(env.BREVO_API_KEY && env.EMAIL_FROM_ADDRESS);
}

function isEligible(user, email) {
  return user?.email === email && user.isEmailVerified && user.accountStatus === 'active';
}

function digest(user, nonce, code) {
  return createHmac('sha256', env.EMAIL_OTP_SECRET)
    .update(JSON.stringify(['email-login-v1', user.id, user.email, user.passwordHash, nonce, code]))
    .digest();
}

async function forEligibleAccount(email, operation) {
  const lookup = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!lookup) return null;
  return withAccountSessionLock(lookup.id, async (tx) => {
    const user = await tx.user.findUnique({ where: { id: lookup.id } });
    if (!isEligible(user, email)) return null;
    return operation(tx, user);
  });
}

export function issueEmailLoginCode(email) {
  return forEligibleAccount(email, async (tx, user) => {
    const existing = await tx.emailLoginChallenge.findUnique({ where: { userId: user.id } });
    const now = new Date();
    if (existing && now.getTime() - existing.issuedAt.getTime() < resendCooldownMs) return null;

    const nonce = randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const challenge = {
      nonce,
      codeDigest: digest(user, nonce, code).toString('hex'),
      issuedAt: now,
      expiresAt: new Date(now.getTime() + codeLifetimeMs),
      attempts: 0,
      consumedAt: null,
    };
    await tx.emailLoginChallenge.upsert({
      where: { userId: user.id },
      create: { ...challenge, userId: user.id },
      update: challenge,
    });
    return { to: user.email, code };
  });
}

export async function deliverEmailLoginCode({ to, code }) {
  return sendEmail({
    to,
    subject: 'Your Virexo sign-in code',
    text: `Your sign-in code is ${code}. It expires in 10 minutes. If you did not request this code, ignore this email.`,
    privateDelivery: true,
  });
}

export function verifyEmailLoginCode(email, code) {
  return forEligibleAccount(email, async (tx, user) => {
    const challenge = await tx.emailLoginChallenge.findUnique({ where: { userId: user.id } });
    const now = new Date();
    if (!challenge || challenge.consumedAt || challenge.expiresAt <= now || challenge.attempts >= attemptLimit) return null;

    const expected = Buffer.from(challenge.codeDigest, 'hex');
    const provided = digest(user, challenge.nonce, code);
    if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      await tx.emailLoginChallenge.update({
        where: { userId: user.id }, data: { attempts: { increment: 1 } },
      });
      return null;
    }

    const familyId = randomUUID();
    const { token } = generateRefreshToken(user, familyId, false);
    const expiresAt = new Date(now.getTime() + dayMs);
    await tx.emailLoginChallenge.update({
      where: { userId: user.id }, data: { consumedAt: now },
    });
    await storeRefreshSession(tx, user.id, { token, familyId, expiresAt });
    return { user, familyId, token, expiresAt };
  });
}
