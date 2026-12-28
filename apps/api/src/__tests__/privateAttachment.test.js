import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { pruneLocalPrivateUploads } from '../services/privateMediaCleanup.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const savedFlag = env.PRIVATE_MEDIA_LOCAL_ENABLED;

beforeEach(async () => {
  await cleanCollections();
  env.PRIVATE_MEDIA_LOCAL_ENABLED = true;
});
afterAll(async () => {
  env.PRIVATE_MEDIA_LOCAL_ENABLED = savedFlag;
  await prisma.$disconnect();
});

const as = (actor, method, path) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);

async function prepare(actor, room) {
  const response = await as(actor, 'post', `/api/v1/media/conversations/${room.id}/drafts`)
    .attach('file', PNG, 'picture.png').expect(201);
  return response.body.data.draft;
}

function publish(actor, room, draftIds, key = randomUUID()) {
  return as(actor, 'post', '/api/v1/messages').send({
    conversationId: room.id, idempotencyKey: key, attachments: draftIds.map((draftId) => ({ draftId })),
  });
}

describe('Publishing private attachments to a conversation', () => {
  it('only publishes drafts from that sender and room, rolls back partial claims, and deduplicates retries', async () => {
    const [sender, peer] = await Promise.all([createTestUser(), createTestUser()]);
    const members = [{ userId: sender.user.id }, { userId: peer.user.id }];
    const [room, anotherRoom] = await Promise.all([createConversation(members), createConversation(members)]);
    const [draft, peerDraft, otherDraft] = await Promise.all([prepare(sender, room), prepare(peer, room), prepare(sender, anotherRoom)]);

    const wrongOwner = await publish(sender, room, [draft.id, peerDraft.id]).expect(400);
    expect(wrongOwner.body.error.code).toBe('PRIVATE_DRAFT_UNAVAILABLE');
    await publish(sender, room, [otherDraft.id]).expect(400);
    expect(await prisma.message.count()).toBe(0);
    expect((await prisma.privateUpload.findUnique({ where: { id: draft.id } })).claimedAt).toBeNull();

    const key = 'retry-private-attachment';
    const [one, two] = await Promise.all([
      publish(sender, room, [draft.id], key),
      publish(sender, room, [draft.id], key),
    ]);
    expect([one.status, two.status].sort()).toEqual([200, 201]);
    const attachment = one.body.data.message.attachments[0];
    expect(attachment.url).toBe(`/api/v1/media/attachments/${attachment.id}/content`);
    expect(two.body.data.message.attachments[0].id).toBe(attachment.id);
    expect(await prisma.privateAttachmentLink.count()).toBe(1);
    await as(sender, 'get', `/api/v1/media/drafts/${draft.id}/content`).expect(404);
    await as(sender, 'delete', `/api/v1/media/drafts/${draft.id}`).expect(404);
    await publish(sender, room, [draft.id]).expect(400);
  });

  it('delivers bytes only to active participants and stops delivery after room removal or message deletion', async () => {
    const [sender, peer, other] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
    const room = await createConversation([{ userId: sender.user.id }, { userId: peer.user.id }]);
    const draft = await prepare(sender, room);
    const response = await publish(sender, room, [draft.id]).expect(201);
    const message = response.body.data.message;
    const { url } = message.attachments[0];
    const content = await as(peer, 'get', url).expect(200).expect('Cache-Control', 'private, no-store');
    expect(content.body).toEqual(PNG);
    await as(other, 'get', url).expect(404);
    await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: peer.user.id, conversationId: room.id } } });
    await as(peer, 'get', url).expect(404);
    await as(sender, 'delete', `/api/v1/messages/${message.id}/everyone`).expect(200);
    expect(await prisma.privateUpload.findUnique({ where: { id: draft.id } })).toBeNull();
    await as(sender, 'get', url).expect(404);
  });

  it('prunes expired and orphaned local bytes without removing live drafts or attached files', async () => {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    const published = await prepare(owner, room);
    await publish(owner, room, [published.id]).expect(201);
    const [old, orphan, pending] = await Promise.all([
      prepare(owner, room), prepare(owner, room), prepare(owner, room),
    ]);
    await prisma.privateUpload.update({ where: { id: old.id }, data: { expiresAt: new Date(0) } });
    await prisma.privateUpload.update({ where: { id: orphan.id }, data: { claimedAt: new Date() } });
    const dryRun = await pruneLocalPrivateUploads(prisma);
    expect(dryRun).toEqual({ eligible: 2, deleted: 0 });
    expect(await prisma.privateUpload.count()).toBe(4);
    const applied = await pruneLocalPrivateUploads(prisma, { apply: true });
    expect(applied).toEqual({ eligible: 2, deleted: 2 });
    expect((await prisma.privateUpload.findMany({ select: { id: true } })).map(({ id }) => id).sort())
      .toEqual([pending.id, published.id].sort());
  });

});

describe('Cloud storage schema, without provider access', () => {
  async function cloudFixture() {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    const data = {
      ownerId: owner.user.id, conversationId: room.id, filename: 'test.png', mimeType: 'image/png',
      type: 'image', size: PNG.length, expiresAt: new Date(Date.now() + 30_000),
      cloudKey: `virexo_private/${randomUUID()}`, cloudResourceType: 'image',
    };
    return { owner, room, data };
  }

  it('rejects malformed or mixed storage and prevents publishing or reading an unfinished reservation', async () => {
    const { owner, room, data } = await cloudFixture();
    await expect(prisma.privateUpload.create({ data: { ...data, cloudKey: 'caller-controlled' } })).rejects.toThrow();
    await expect(prisma.privateUpload.create({ data: { ...data, data: PNG } })).rejects.toThrow();
    await expect(prisma.privateUpload.create({ data: { ...data, claimedAt: new Date() } })).rejects.toThrow();
    const draft = await prisma.privateUpload.create({ data });
    await publish(owner, room, [draft.id]).expect(400);
    await as(owner, 'get', `/api/v1/media/drafts/${draft.id}/content`).expect(404);
    await as(owner, 'delete', `/api/v1/media/drafts/${draft.id}`).expect(404);
    expect(await prisma.message.count()).toBe(0);
    expect((await prisma.privateUpload.findUniqueOrThrow({ where: { id: draft.id } })).claimedAt).toBeNull();
  });

  it('records cloud deletion only on commit and defers cleanup for missing upload results', async () => {
    const { data, room } = await cloudFixture();
    const ready = await prisma.privateUpload.create({ data: { ...data, cloudFormat: 'png' } });
    const pending = await prisma.privateUpload.create({
      data: { ...data, cloudKey: `virexo_private/${randomUUID()}`, expiresAt: new Date(0) },
    });
    expect(await pruneLocalPrivateUploads(prisma, { apply: true })).toEqual({ eligible: 0, deleted: 0 });
    await expect(prisma.$transaction(async (tx) => {
      await tx.privateUpload.delete({ where: { id: ready.id } });
      expect(await tx.privateCloudDeletion.findUnique({ where: { key: ready.cloudKey } })).not.toBeNull();
      throw new Error('rollback check');
    })).rejects.toThrow('rollback check');
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key: ready.cloudKey } })).toBeNull();

    await prisma.conversation.delete({ where: { id: room.id } });
    const readyJob = await prisma.privateCloudDeletion.findUniqueOrThrow({ where: { key: ready.cloudKey } });
    const pendingJob = await prisma.privateCloudDeletion.findUniqueOrThrow({ where: { key: pending.cloudKey } });
    expect(readyJob.resourceType).toBe('image');
    expect(pendingJob.nextAttemptAt.getTime() - readyJob.nextAttemptAt.getTime()).toBe(120_000);
    await prisma.privateCloudDeletion.deleteMany({ where: { key: { in: [ready.cloudKey, pending.cloudKey] } } });
  });
});
