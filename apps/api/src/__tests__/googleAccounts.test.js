import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleLoginSession, linkGoogleAccount } from '../services/googleAccounts.js';
import { hashPassword, verifyRefreshToken } from '../utils/token.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';

const password = 'SyntheticPassword123!';
let passwordHash;
beforeEach(async () => {
  await cleanCollections();
  passwordHash ??= await hashPassword(password);
});
afterAll(() => prisma.$disconnect());

describe('Explicit Google account linkage', () => {
  it('requires existing account credentials and opens a normal refresh family only after linking the stable subject', async () => {
    const { user } = await createTestUser({ passwordHash });
    const subject = 'trusted-google-subject';
    await expect(createGoogleLoginSession(subject)).rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });
    await expect(linkGoogleAccount({ userId: user.id, subject, password: 'incorrect' }))
      .rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });
    expect(await prisma.googleIdentity.count()).toBe(0);
    await linkGoogleAccount({ userId: user.id, subject, password });
    await linkGoogleAccount({ userId: user.id, subject, password });
    const session = await createGoogleLoginSession(subject);
    expect(session.user.id).toBe(user.id);
    expect(session.user).not.toHaveProperty('passwordHash');
    expect(verifyRefreshToken(session.token)).toMatchObject({ userId: user.id, familyId: session.familyId });
    expect(await prisma.refreshToken.count({ where: { userId: user.id, familyId: session.familyId } })).toBe(1);
  });

  it('cannot silently swap or move a linked identity to another account', async () => {
    const [{ user: owner }, { user: other }] = await Promise.all([createTestUser({ passwordHash }), createTestUser({ passwordHash })]);
    const subject = 'stable-link-only';
    const result = await Promise.allSettled([
      linkGoogleAccount({ userId: owner.id, subject, password }),
      linkGoogleAccount({ userId: other.id, subject, password }),
    ]);
    expect(result.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(result.find((entry) => entry.status === 'rejected').reason.code).toBe('GOOGLE_LINK_CONFLICT');
    const chosen = await prisma.googleIdentity.findUniqueOrThrow({ where: { subject } });
    await expect(linkGoogleAccount({ userId: chosen.userId, subject: 'another-identity', password }))
      .rejects.toMatchObject({ code: 'GOOGLE_LINK_CONFLICT' });
    expect(await prisma.googleIdentity.count()).toBe(1);
  });

  it('denies Google sessions to suspended or removed accounts', async () => {
    const { user } = await createTestUser({ passwordHash });
    const subject = 'test-suspended-subject';
    await linkGoogleAccount({ userId: user.id, subject, password });
    await prisma.user.update({ where: { id: user.id }, data: { accountStatus: 'suspended' } });
    await expect(createGoogleLoginSession(subject)).rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
    await prisma.user.delete({ where: { id: user.id } });
    expect(await prisma.googleIdentity.count()).toBe(0);
    await expect(createGoogleLoginSession(subject)).rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });
  });
});
