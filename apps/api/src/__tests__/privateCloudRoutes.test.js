import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const runtime = vi.hoisted(() => ({ enabled: false, put: vi.fn(), read: vi.fn() }));
vi.mock('../services/privateMediaProvider.js', () => ({
  cloudPrivateMediaEnabled: () => runtime.enabled,
  getPrivateCloudProvider: () => runtime.enabled ? { put: runtime.put, read: runtime.read } : null,
}));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const as = (actor, verb, path) => request(app)[verb](path).set('Authorization', `Bearer ${actor.token}`);

beforeEach(async () => {
  await cleanCollections();
  runtime.enabled = true;
  runtime.put.mockReset();
  runtime.read.mockReset();
});
afterAll(() => prisma.$disconnect());

describe('Private cloud route and database integration with a provider double', () => {
  async function fixture() {
    const [owner, peer, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
    const room = await createConversation([{ userId: owner.user.id }, { userId: peer.user.id }]);
    const url = `/api/v1/media/conversations/${room.id}/drafts`;
    return { owner, peer, outsider, room, url };
  }

  it('reserves before upload, publishes an opaque attachment and limits delivery to participants', async () => {
    const { owner, peer, outsider, room, url } = await fixture();
    runtime.put.mockImplementation(async (buffer, resourceType, key) => {
      const stored = await prisma.privateUpload.findUniqueOrThrow({ where: { cloudKey: key } });
      expect(stored.data).toBeNull();
      expect(stored.cloudFormat).toBeNull();
      expect(buffer).toEqual(PNG);
      return { key, resourceType, bytes: buffer.length, format: 'png' };
    });
    runtime.read.mockResolvedValue(PNG);
    await as(outsider, 'post', url).attach('file', PNG, 'private.png').expect(403);
    expect(runtime.put).not.toHaveBeenCalled();
    const draft = (await as(owner, 'post', url).attach('file', PNG, 'private.png').expect(201)).body.data.draft;
    expect(draft).not.toHaveProperty('cloudKey');
    expect(draft).not.toHaveProperty('cloudFormat');
    const stored = await prisma.privateUpload.findUniqueOrThrow({ where: { id: draft.id } });
    expect(stored.data).toBeNull();
    expect(stored.cloudFormat).toBe('png');

    const message = (await as(owner, 'post', '/api/v1/messages').send({
      conversationId: room.id, idempotencyKey: randomUUID(), attachments: [{ draftId: draft.id }],
    }).expect(201)).body.data.message;
    expect(JSON.stringify(message)).not.toContain(stored.cloudKey);
    const contentUrl = message.attachments[0].url;
    await as(outsider, 'get', contentUrl).expect(404);
    expect(runtime.read).not.toHaveBeenCalled();
    const response = await as(peer, 'get', contentUrl).expect(200).expect('Cache-Control', 'private, no-store');
    expect(runtime.read).toHaveBeenCalledExactlyOnceWith({ format: 'png', bytes: PNG.length, key: stored.cloudKey, resourceType: 'image' });
    expect(response.body).toEqual(PNG);

    runtime.read.mockImplementationOnce(async () => {
      await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: peer.user.id, conversationId: room.id } } });
      return PNG;
    });
    await as(peer, 'get', contentUrl).expect(404);
    await as(peer, 'get', contentUrl).expect(404);
    await as(owner, 'delete', `/api/v1/messages/${message.id}/everyone`).expect(200);
    await as(owner, 'get', contentUrl).expect(404);
    expect(runtime.read).toHaveBeenCalledTimes(2);
    const job = await prisma.privateCloudDeletion.findUniqueOrThrow({ where: { key: stored.cloudKey } });
    expect(job.resourceType).toBe('image');
    await prisma.privateCloudDeletion.delete({ where: { key: stored.cloudKey } });
  });

  it('records a cleanup job after an ambiguous upload failure and never publishes the draft', async () => {
    const { owner, url } = await fixture();
    runtime.put.mockRejectedValue(new Error('simulated connection failure'));
    const response = await as(owner, 'post', url).attach('file', PNG, 'private.png').expect(503);
    expect(response.body.error.code).toBe('PRIVATE_STORAGE_UNAVAILABLE');
    expect(await prisma.privateUpload.count()).toBe(0);
    const key = runtime.put.mock.calls[0][2];
    expect(await prisma.privateCloudDeletion.findUnique({ where: { key } })).not.toBeNull();
    await prisma.privateCloudDeletion.delete({ where: { key } });
  });
});
