import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runPrivateCloudMaintenance } from '../services/privateCloudMaintenance.js';
import { assertDisposableDatabase } from './disposableDatabase.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const key = () => `virexo_private/${randomUUID()}`;
beforeEach(async () => {
  assertDisposableDatabase({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL });
  await cleanCollections();
  await prisma.privateCloudDeletion.deleteMany();
});
afterAll(() => prisma.$disconnect());

async function staleUpload() {
  const owner = await createTestUser();
  const room = await createConversation([{ userId: owner.user.id }]);
  return prisma.privateUpload.create({
    data: {
      ownerId: owner.user.id, conversationId: room.id, filename: 'synthetic.png', mimeType: 'image/png',
      type: 'image', size: 1, expiresAt: new Date(0), cloudKey: key(), cloudFormat: 'png', cloudResourceType: 'image',
    },
  });
}

describe('One-shot private cloud maintenance', () => {
  it('reports both stages without deleting rows or calling a provider by default', async () => {
    const [draft, existing] = await Promise.all([
      staleUpload(),
      prisma.privateCloudDeletion.create({ data: { key: key(), resourceType: 'video', nextAttemptAt: new Date(0) } }),
    ]);
    const remove = vi.fn();
    expect(await runPrivateCloudMaintenance(prisma, { storage: { remove } })).toEqual({
      expiration: { eligible: 1, deleted: 0 }, deletion: { ready: 1, removed: 0, deferred: 0 },
    });
    expect(remove).not.toHaveBeenCalled();
    expect(await prisma.privateUpload.findUnique({ where: { id: draft.id } })).not.toBeNull();
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key: existing.key } })).not.toBeNull();
  });

  it('refuses apply without an adapter before touching rows, then retires and drains eligible keys', async () => {
    const draft = await staleUpload();
    await expect(runPrivateCloudMaintenance(prisma, { apply: true })).rejects.toThrow(TypeError);
    expect(await prisma.privateUpload.findUnique({ where: { id: draft.id } })).not.toBeNull();
    const remove = vi.fn().mockResolvedValue(undefined);
    expect(await runPrivateCloudMaintenance(prisma, { apply: true, storage: { remove }, now: () => new Date(1000) })).toEqual({
      expiration: { eligible: 1, deleted: 1 }, deletion: { ready: 0, removed: 0, deferred: 0 },
    });
    expect(remove).not.toHaveBeenCalled();
    const job = await prisma.privateCloudDeletion.findUniqueOrThrow({ where: { key: draft.cloudKey } });
    expect(await runPrivateCloudMaintenance(prisma, { apply: true, storage: { remove }, now: () => job.nextAttemptAt })).toEqual({
      expiration: { eligible: 0, deleted: 0 }, deletion: { ready: 1, removed: 1, deferred: 0 },
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith({ key: draft.cloudKey, resourceType: 'image' });
    expect(await prisma.privateUpload.count()).toBe(0);
    expect(await prisma.privateCloudDeletion.count()).toBe(0);
  });
});
