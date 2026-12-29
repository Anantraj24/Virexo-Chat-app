import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleLoginSession, linkGoogleAccount, unlinkGoogleAccount } from '../services/googleAccounts.js';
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

describe('Google identity disconnection ordering', () => {
  it('serializes concurrent unlink requests and Google sign-in while preserving pre-existing sessions', async () => {
    const { user } = await createTestUser({ passwordHash });
    const subject = 'unlink-concurrency';
    await linkGoogleAccount({ userId: user.id, subject, password });
    const current = await createGoogleLoginSession(subject);
    const operation = { userId: user.id, familyId: current.familyId, password };
    const results = await Promise.allSettled([
      unlinkGoogleAccount(operation), createGoogleLoginSession(subject), unlinkGoogleAccount(operation),
    ]);
    expect(results[0].status).toBe('fulfilled');
    expect(results[2].status).toBe('fulfilled');
    if (results[1].status === 'fulfilled') {
      expect(results[1].value.user.id).toBe(user.id);
      expect(await prisma.refreshToken.count({ where: { userId: user.id, familyId: results[1].value.familyId } })).toBe(1);
    } else {
      expect(results[1].reason.code).toBe('GOOGLE_ACCOUNT_UNAVAILABLE');
    }
    await expect(createGoogleLoginSession(subject)).rejects.toMatchObject({ code: 'GOOGLE_ACCOUNT_UNAVAILABLE' });
    expect(await prisma.googleIdentity.count()).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: user.id, familyId: current.familyId } })).toBe(1);
  });

  it('rejects an unlink that was waiting for the account lock when its password and sessions changed', async () => {
    const { user } = await createTestUser({ passwordHash });
    const subject = 'unlink-reset-race';
    await linkGoogleAccount({ userId: user.id, subject, password });
    const current = await createGoogleLoginSession(subject);
    const replacementHash = await hashPassword('DifferentSyntheticPassword123!');
    let pending;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      pending = unlinkGoogleAccount({ userId: user.id, familyId: current.familyId, password })
        .then(() => ({ resolved: true }), (error) => ({ error }));
      // Wait for the concurrent request to finish password verification and block on our row lock.
      let waiting = false;
      for (let i = 0; i < 80; i += 1) {
        await tx.$queryRaw`SELECT pg_stat_clear_snapshot()::text`;
        const [state] = await tx.$queryRaw`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query LIKE '%"User"%FOR UPDATE%'
        ) AS waiting`;
        if (state.waiting) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(true);
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: replacementHash } });
      await tx.refreshToken.deleteMany({ where: { userId: user.id } });
    }, { timeout: 10000 });
    expect(await pending).toMatchObject({ error: { code: 'GOOGLE_UNLINK_REAUTH_REQUIRED' } });
    expect(await prisma.googleIdentity.findUnique({ where: { subject } })).toMatchObject({ userId: user.id });
    expect(await prisma.refreshToken.count({ where: { userId: user.id } })).toBe(0);
  });

});
