import { randomBytes } from 'node:crypto';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { hashToken } from '../utils/token.js';
import { sendPasswordResetEmail } from './emailService.js';
import { withAccountSessionLock } from './refreshSessionService.js';

const lifetimeMs = 60 * 60 * 1000;
const cooldownMs = 60 * 1000;

export async function issuePasswordReset(email) {
  // Console delivery is local-only. Do not create undeliverable credentials in production.
  if (env.isProduction && (env.EMAIL_PROVIDER !== 'brevo' || !env.BREVO_API_KEY || !env.EMAIL_FROM_ADDRESS)) return null;
  const lookup = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!lookup) return null;
  return withAccountSessionLock(lookup.id, async (tx) => {
    const user = await tx.user.findUnique({ where: { id: lookup.id } });
    if (!user || user.email !== email || user.accountStatus !== 'active') return null;
    const now = Date.now();
    if (user.passwordResetToken && user.passwordResetExpires?.getTime() > now + lifetimeMs - cooldownMs) return null;

    const rawToken = randomBytes(32).toString('hex');
    const hashedToken = hashToken(rawToken);
    await tx.user.update({
      where: { id: user.id },
      data: { passwordResetToken: hashedToken, passwordResetExpires: new Date(now + lifetimeMs) },
    });
    return { userId: user.id, email: user.email, username: user.username, rawToken, hashedToken };
  });
}

export async function deliverPasswordReset(delivery) {
  const result = await sendPasswordResetEmail(delivery.email, delivery.username, delivery.rawToken);
  if (!result?.success) {
    // A late failure must never clear a replacement reset credential.
    await prisma.user.updateMany({
      where: { id: delivery.userId, passwordResetToken: delivery.hashedToken },
      data: { passwordResetToken: null, passwordResetExpires: null },
    });
  }
}
