import { randomUUID } from 'node:crypto';
import prisma from '../config/prisma.js';
import { AppError, UnauthorizedError } from '../utils/errors.js';
import { comparePassword, generateRefreshTokenUntil } from '../utils/token.js';
import { storeRefreshSession, withAccountSessionLock } from './refreshSessionService.js';

const invalid = () => new UnauthorizedError('Could not continue with Google.', 'GOOGLE_ACCOUNT_UNAVAILABLE');
const conflict = () => new AppError('This local account or Google identity is already linked.', 409, 'GOOGLE_LINK_CONFLICT');
const validSubject = (subject) => typeof subject === 'string' && /^[!-~]{1,255}$/.test(subject);
const accountFields = {
  id: true, username: true, email: true, avatarUrl: true, displayName: true, role: true,
  isEmailVerified: true, accountStatus: true,
};

export async function linkGoogleAccount({ userId, subject, password }) {
  if (!validSubject(subject) || typeof password !== 'string' || password.length > 128 || !password) throw invalid();
  const initial = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  if (!initial || !await comparePassword(password, initial.passwordHash)) throw invalid();

  try {
    const linked = await withAccountSessionLock(userId, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { accountStatus: true, passwordHash: true } });
      if (!user || user.accountStatus === 'suspended' || user.passwordHash !== initial.passwordHash) throw invalid();

      const byUser = await tx.googleIdentity.findUnique({ where: { userId }, select: { subject: true } });
      if (byUser?.subject === subject) return true;
      if (byUser) throw conflict();
      await tx.googleIdentity.create({ data: { subject, userId } });
      return true;
    });
    if (!linked) throw invalid();
  } catch (error) {
    if (error?.code === 'P2002') throw conflict();
    throw error;
  }
}

export async function createGoogleLoginSession(subject) {
  if (!validSubject(subject)) throw invalid();
  const link = await prisma.googleIdentity.findUnique({ where: { subject }, select: { userId: true } });
  if (!link) throw invalid();
  const session = await withAccountSessionLock(link.userId, async (tx) => {
    const existing = await tx.googleIdentity.findUnique({ where: { subject }, select: { userId: true } });
    const user = await tx.user.findUnique({ where: { id: link.userId }, select: accountFields });
    if (existing?.userId !== link.userId || !user) throw invalid();
    const { accountStatus, ...safeUser } = user;
    if (accountStatus === 'suspended') throw invalid();
    const familyId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + 24 * 60 * 60;
    const expiresAt = new Date(expires * 1000);
    const token = generateRefreshTokenUntil(user, familyId, expires);
    await storeRefreshSession(tx, user.id, { token, familyId, expiresAt });
    return { user: safeUser, token, familyId, expiresAt };
  });
  if (!session) throw invalid();
  return session;
}
