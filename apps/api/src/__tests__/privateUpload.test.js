import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const root = '/api/v1/media';
const originalFlag = env.PRIVATE_MEDIA_LOCAL_ENABLED;

beforeEach(async () => {
  await cleanCollections();
  env.PRIVATE_MEDIA_LOCAL_ENABLED = true;
});
afterAll(async () => {
  env.PRIVATE_MEDIA_LOCAL_ENABLED = originalFlag;
  await prisma.$disconnect();
});

function as(actor, method, path) {
  return request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
}
function upload(actor, conversationId) {
  return as(actor, 'post', `${root}/conversations/${conversationId}/drafts`).attach('file', PNG, 'sample.png');
}
async function fixture() {
  const [sender, peer, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: sender.user.id }, { userId: peer.user.id }]);
  return { sender, peer, outsider, room };
}

describe('Local private upload drafts', () => {
  it('is disabled unless explicitly enabled and denies attachment requests to non-members', async () => {
    const { sender, outsider, room } = await fixture();
    env.PRIVATE_MEDIA_LOCAL_ENABLED = false;
    await upload(sender, room.id).expect(404);
    env.PRIVATE_MEDIA_LOCAL_ENABLED = true;
    await upload(outsider, room.id).expect(403);
    expect(await prisma.privateUpload.count()).toBe(0);
  });

  it('keeps the draft private and returns the same bytes only to its owner in the room', async () => {
    const { sender, peer, room } = await fixture();
    const { body } = await upload(sender, room.id).expect(201);
    const { draft } = body.data;
    expect(draft).toMatchObject({ conversationId: room.id, type: 'image', filename: 'sample.png', size: PNG.length });
    expect(draft).not.toHaveProperty('data');
    expect(draft).not.toHaveProperty('url');
    const path = `${root}/drafts/${draft.id}`;
    const own = await as(sender, 'get', `${path}/content`).expect(200).expect('Cache-Control', 'private, no-store');
    expect(own.headers['content-disposition']).toMatch(/attachment/);
    expect(own.headers['x-content-type-options']).toBe('nosniff');
    expect(own.body).toEqual(PNG);
    await as(peer, 'get', `${path}/content`).expect(404);
    await as(peer, 'delete', path).expect(404);
    await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: sender.user.id, conversationId: room.id } } });
    await as(sender, 'get', `${path}/content`).expect(404);
    await as(sender, 'delete', path).expect(204);
    expect(await prisma.privateUpload.count()).toBe(0);
  });

  it('rejects mislabeled and oversized files without storing a private draft', async () => {
    const { sender, room } = await fixture();
    const path = `${root}/conversations/${room.id}/drafts`;
    const mislabeled = await as(sender, 'post', path)
      .attach('file', Buffer.from('plain text'), { filename: 'sample.png', contentType: 'image/png' }).expect(400);
    expect(mislabeled.body.error.code).toBe('MEDIA_CONTENT_MISMATCH');

    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1);
    PNG.copy(oversized);
    const rejected = await as(sender, 'post', path)
      .attach('file', oversized, { filename: 'large.png', contentType: 'image/png' }).expect(413);
    expect(rejected.body.error.code).toBe('FILE_TOO_LARGE');
    expect(await prisma.privateUpload.count()).toBe(0);
  });

  it('expires old drafts and keeps the per-account storage bound under concurrent uploads', async () => {
    const { sender, room } = await fixture();
    const first = await upload(sender, room.id).expect(201);
    const id = first.body.data.draft.id;
    await prisma.privateUpload.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await as(sender, 'get', `${root}/drafts/${id}/content`).expect(404);
    const response = await Promise.all(Array.from({ length: 4 }, () => upload(sender, room.id)));
    expect(response.map(({ status }) => status).sort()).toEqual([201, 201, 201, 400]);
    expect(await prisma.privateUpload.count()).toBe(3);
    expect(await prisma.privateUpload.findUnique({ where: { id } })).toBeNull();
  });
});

it('keeps the upload reservation compatible with a simultaneous committed write in the same room', async () => {
  const { sender, room } = await fixture();
  let concurrentUpload;
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${room.id} FOR UPDATE`;
    concurrentUpload = upload(sender, room.id).then(response => response);
    // The actual upload reservation is waiting on the conversation FK while holding
    // the account serialization lock. Observe the blocked query rather than
    // relying on a fixed scheduling delay.
    await expect.poll(async () => {
      const [row] = await prisma.$queryRaw`
        SELECT COUNT(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock' AND query ILIKE '%INSERT INTO%' AND query ILIKE '%PrivateUpload%'
      `;
      return row.count;
    }, { timeout: 5000, interval: 50 }).toBeGreaterThan(0);
    // This insert needs a foreign-key key-share lock on the same user's row.
    // A FOR UPDATE account lock held by the upload creates a deadlock here.
    await tx.message.create({ data: { conversationId: room.id, senderId: sender.user.id, content: 'Concurrent synthetic message' } });
  }, { timeout: 12000 });
  const result = await concurrentUpload;
  expect(result.status).toBe(201);
  expect(await prisma.privateUpload.count({ where: { ownerId: sender.user.id, conversationId: room.id } })).toBe(1);
  expect(await prisma.message.count({ where: { conversationId: room.id } })).toBe(1);
});
