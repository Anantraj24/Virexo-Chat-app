import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoogleChallengeService, GOOGLE_CHALLENGE_TTL_MS } from '../services/googleChallenge.js';
import { assertDisposableDatabase } from './disposableDatabase.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';

const origin = 'http://127.0.0.1:4178';
const anotherOrigin = 'https://alternate.example.test';
let time;
let verifyIdentity;
let service;

beforeEach(async () => {
  assertDisposableDatabase({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL });
  await cleanCollections();
  await prisma.googleIdentityChallenge.deleteMany();
  time = new Date();
  verifyIdentity = vi.fn().mockResolvedValue({ subject: 'synthetic-subject' });
  service = createGoogleChallengeService({ db: prisma, allowedOrigins: [origin, anotherOrigin], verifyIdentity, now: () => time });
});
afterAll(() => prisma.$disconnect());

describe('Single-use Google identity challenge', () => {
  it('binds the provider nonce to the issued browser proof and only consumes once', async () => {
    const ticket = await service.issue({ origin, purpose: 'login' });
    const stored = await prisma.googleIdentityChallenge.findFirstOrThrow();
    expect(stored.proofDigest).not.toBe(ticket.proof);
    expect(stored.nonce).toBe(ticket.nonce);
    const request = { origin, purpose: 'login', proof: ticket.proof, credential: 'synthetic-credential' };
    const outcomes = await Promise.allSettled([service.consume(request), service.consume(request)]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toEqual([
      { status: 'fulfilled', value: { subject: 'synthetic-subject' } },
    ]);
    for (const call of verifyIdentity.mock.calls) expect(call).toEqual(['synthetic-credential', ticket.nonce]);
    await expect(service.consume(request)).rejects.toMatchObject({ code: 'GOOGLE_CHALLENGE_INVALID' });
  });

  it('rejects a wrong browser proof, origin, purpose or local account before the SDK is contacted', async () => {
    const [owner, alternate] = await Promise.all([createTestUser(), createTestUser()]);
    const ticket = await service.issue({ origin, purpose: 'link', userId: owner.user.id });
    const request = { origin, purpose: 'link', userId: owner.user.id, proof: ticket.proof, credential: 'synthetic-credential' };
    for (const mutation of [
      { proof: 'z'.repeat(43) }, { origin: anotherOrigin }, { userId: alternate.user.id }, { purpose: 'login', userId: null },
    ]) {
      await expect(service.consume({ ...request, ...mutation })).rejects.toMatchObject({ code: 'GOOGLE_CHALLENGE_INVALID' });
    }
    await expect(service.consume({ ...request, origin: 'https://not-allowed.example.test' }))
      .rejects.toMatchObject({ code: 'GOOGLE_ORIGIN_NOT_ALLOWED' });
    expect(verifyIdentity).not.toHaveBeenCalled();
    await prisma.user.delete({ where: { id: owner.user.id } });
    expect(await prisma.googleIdentityChallenge.count()).toBe(0);
  });

  it('rejects expiry both before provider validation and while the SDK is in flight', async () => {
    const ticket = await service.issue({ origin, purpose: 'login' });
    const request = { origin, purpose: 'login', proof: ticket.proof, credential: 'synthetic-credential' };
    const issued = time;
    time = new Date(issued.getTime() + GOOGLE_CHALLENGE_TTL_MS);
    await expect(service.consume(request)).rejects.toMatchObject({ code: 'GOOGLE_CHALLENGE_INVALID' });
    expect(verifyIdentity).not.toHaveBeenCalled();
    time = issued;
    verifyIdentity.mockImplementationOnce(async () => {
      time = new Date(issued.getTime() + GOOGLE_CHALLENGE_TTL_MS);
      return { subject: 'synthetic-subject' };
    });
    await expect(service.consume(request)).rejects.toMatchObject({ code: 'GOOGLE_CHALLENGE_INVALID' });
  });
  it('retires expired challenge records without invalidating active browser proofs', async () => {
    await service.issue({ origin, purpose: 'login' });
    time = new Date(time.getTime() + GOOGLE_CHALLENGE_TTL_MS);
    const active = await service.issue({ origin, purpose: 'login' });
    expect(await service.retireExpired()).toBe(1);
    expect(await service.retireExpired()).toBe(0);
    await expect(service.consume({ ...active, origin, purpose: 'login', credential: 'synthetic' }))
      .resolves.toEqual({ subject: 'synthetic-subject' });
  });

});
