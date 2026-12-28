import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { processPrivateCloudDeletions } from '../services/privateCloudJobs.js';
import { assertDisposableDatabase } from './disposableDatabase.js';
import { createConversation, createTestUser, prisma } from './testSetup.js';

const fixtureTime = new Date('2026-12-28T12:00:00.000Z');
const key = () => `virexo_private/${randomUUID()}`;
const fixtures = new Set();

async function job(nextAttemptAt = fixtureTime) {
  assertDisposableDatabase({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL });
  const objectKey = key();
  fixtures.add(objectKey);
  return prisma.privateCloudDeletion.create({ data: { key: objectKey, resourceType: 'image', nextAttemptAt } });
}
afterEach(async () => {
  if (fixtures.size) await prisma.privateCloudDeletion.deleteMany({ where: { key: { in: [...fixtures] } } });
  fixtures.clear();
});
afterAll(() => prisma.$disconnect());

describe('Private cloud deletion jobs on disposable PostgreSQL', () => {
  it('lists only due jobs and does not contact storage in a dry run', async () => {
    const ready = await job();
    const later = await job(new Date(fixtureTime.getTime() + 60_000));
    const remove = vi.fn();
    expect(await processPrivateCloudDeletions(prisma, { storage: { remove }, now: () => fixtureTime }))
      .toEqual({ ready: 1, removed: 0, deferred: 0 });
    expect(remove).not.toHaveBeenCalled();
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key: ready.key } })).not.toBeNull();
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key: later.key } })).not.toBeNull();
  });

  it('leases across concurrent workers and deletes the provider object only once', async () => {
    const ready = await job();
    const remove = vi.fn().mockResolvedValue(undefined);
    const options = { apply: true, storage: { remove }, now: () => fixtureTime };
    const results = await Promise.all([
      processPrivateCloudDeletions(prisma, options),
      processPrivateCloudDeletions(prisma, options),
    ]);
    expect(results[0].removed + results[1].removed).toBe(1);
    expect(remove).toHaveBeenCalledExactlyOnceWith({ key: ready.key, resourceType: 'image' });
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key: ready.key } })).toBeNull();
  });

  it('keeps a failed deletion and retries only after backoff', async () => {
    const ready = await job();
    const remove = vi.fn().mockRejectedValueOnce(new Error('provider unavailable')).mockResolvedValueOnce(undefined);
    let currentTime = fixtureTime;
    const options = { apply: true, storage: { remove }, now: () => currentTime };
    expect(await processPrivateCloudDeletions(prisma, options)).toEqual({ ready: 1, removed: 0, deferred: 1 });
    const retry = await prisma.privateCloudDeletion.findUniqueOrThrow({ where: { key: ready.key } });
    expect(retry.attempts).toBe(1);
    expect(retry.nextAttemptAt.getTime() - fixtureTime.getTime()).toBe(30_000);
    expect(await processPrivateCloudDeletions(prisma, options)).toEqual({ ready: 0, removed: 0, deferred: 0 });
    currentTime = retry.nextAttemptAt;
    expect(await processPrivateCloudDeletions(prisma, options)).toEqual({ ready: 1, removed: 1, deferred: 0 });
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('refuses to delete an object still referenced by a draft', async () => {
    const ready = await job();
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    const draft = await prisma.privateUpload.create({
      data: {
        ownerId: owner.user.id, conversationId: room.id, filename: 'test.png', mimeType: 'image/png',
        type: 'image', size: 1, expiresAt: new Date(), cloudKey: ready.key,
        cloudResourceType: 'image', cloudFormat: 'png',
      },
    });
    try {
      const remove = vi.fn();
      const options = { apply: true, storage: { remove }, now: () => fixtureTime };
      expect(await processPrivateCloudDeletions(prisma, options)).toEqual({ ready: 1, removed: 0, deferred: 1 });
      expect(remove).not.toHaveBeenCalled();
    } finally {
      await prisma.privateUpload.delete({ where: { id: draft.id } });
    }
  });
});
