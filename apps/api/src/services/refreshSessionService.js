import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { generateRefreshTokenUntil, hashToken } from '../utils/token.js';

export async function withAccountSessionLock(userId, operation) {
  return prisma.$transaction(async (tx) => {
    // All rotation and logout operations for one account serialize on its existing user row.
    const users = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    if (users.length === 0) return null;
    return operation(tx);
  }, { isolationLevel: 'ReadCommitted' });
}

export async function storeRefreshSession(tx, userId, { token, familyId, expiresAt }) {
  await tx.refreshToken.deleteMany({ where: { userId, expiresAt: { lte: new Date() } } });
  const overflow = await tx.refreshToken.findMany({
    where: { userId },
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: 9,
  });
  if (overflow.length) {
    await tx.refreshToken.deleteMany({ where: { userId, id: { in: overflow.map(({ id }) => id) } } });
  }
  await tx.refreshToken.create({ data: { userId, familyId, hash: hashToken(token), expiresAt } });
}

export function createAuthenticatedRefreshSession(userId, expectedPasswordHash, { token, familyId, expiresAt }) {
  return withAccountSessionLock(userId, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, accountStatus: true },
    });
    // Password verification happened before the lock; a reset may have changed the account.
    if (user.accountStatus !== 'active' || user.passwordHash !== expectedPasswordHash) return false;

    await storeRefreshSession(tx, userId, { token, familyId, expiresAt });
    return true;
  });
}

export async function rotateRefreshSession({ userId, familyId, exp }, rawToken) {
  const hash = hashToken(rawToken);
  return withAccountSessionLock(userId, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, email: true, role: true, accountStatus: true },
    });
    const family = { userId, familyId };

    if (user.accountStatus !== 'active') {
      await clearRevokedSessions(tx, family);
      return { error: user.accountStatus === 'suspended' ? 'ACCOUNT_SUSPENDED' : 'INVALID_REFRESH_TOKEN' };
    }

    const existing = await tx.refreshToken.findFirst({ where: { ...family, hash } });
    if (!existing) {
      await clearRevokedSessions(tx, family);
      return { error: 'TOKEN_REUSE_DETECTED' };
    }

    const expirySeconds = Math.min(exp, Math.floor(existing.expiresAt.getTime() / 1000));
    if (expirySeconds <= Math.floor(Date.now() / 1000)) {
      await clearRevokedSessions(tx, family);
      return { error: 'INVALID_REFRESH_TOKEN' };
    }

    const token = generateRefreshTokenUntil(user, familyId, expirySeconds);
    const expiresAt = new Date(expirySeconds * 1000);
    await tx.refreshToken.delete({ where: { id: existing.id } });
    await tx.refreshToken.create({
      data: { ...family, hash: hashToken(token), expiresAt },
    });

    return { token, expiresAt, user };
  });
}

async function clearRevokedSessions(tx, where) {
  const result = await tx.refreshToken.deleteMany({ where });
  if (env.WEB_PUSH_REGISTRATION_ENABLED) await tx.webPushSubscription.deleteMany({ where });
  if (env.PUSH_DEVICE_REGISTRATION_ENABLED) await tx.pushDevice.deleteMany({ where });
  return result;
}

export function revokeRefreshSessions(userId, familyId) {
  return withAccountSessionLock(userId, (tx) =>
    clearRevokedSessions(tx, { userId, ...(familyId ? { familyId } : {}) })
  );
}

export function updatePasswordAndRevokeSessions({ userId, resetHash, passwordHash }) {
  return withAccountSessionLock(userId, async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id: userId, accountStatus: 'active', passwordResetToken: resetHash, passwordResetExpires: { gt: new Date() } },
      data: { passwordHash, passwordResetToken: null, passwordResetExpires: null },
    });
    if (updated.count !== 1) return false;
    await clearRevokedSessions(tx, { userId });
    return true;
  });
}

export async function listRefreshSessions(userId, currentHash, currentFamilyId) {
  const rows = await prisma.refreshToken.findMany({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { familyId: true, hash: true, createdAt: true, expiresAt: true },
    take: 50,
  });
  const sessions = new Map();
  for (const row of rows) {
    const previous = sessions.get(row.familyId);
    const isCurrent = currentFamilyId !== undefined
      ? row.familyId === currentFamilyId
      : Boolean(currentHash && row.hash === currentHash);
    if (previous) {
      if (isCurrent) previous.current = true;
      continue;
    }
    sessions.set(row.familyId, {
      id: row.familyId,
      rotatedAt: row.createdAt,
      expiresAt: row.expiresAt,
      current: isCurrent,
    });
  }
  return [...sessions.values()];
}

// Access credentials issued before session binding remain valid until their original expiry.
export async function isAccessSessionActive(userId, familyId) {
  if (familyId === undefined) return Boolean(await prisma.user.findFirst({
    where: { id: userId, accountStatus: { not: 'closed' } }, select: { id: true }
  }));
  if (typeof familyId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(familyId)) {
    return false;
  }
  return Boolean(await prisma.refreshToken.findFirst({
    where: { userId, familyId, expiresAt: { gt: new Date() } },
    select: { id: true },
  }));
}
