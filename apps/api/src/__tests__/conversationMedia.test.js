import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const localMedia = env.PRIVATE_MEDIA_LOCAL_ENABLED;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const route = (room) => `/api/v1/conversations/${room.id}/media`;
const as = (actor, method, path) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
beforeEach(async () => {
  await cleanCollections();
  env.PRIVATE_MEDIA_LOCAL_ENABLED = true;
});
afterAll(async () => {
  env.PRIVATE_MEDIA_LOCAL_ENABLED = localMedia;
  await prisma.$disconnect();
});

async function upload(actor, room, name) {
  const result = await as(actor, 'post', `/api/v1/media/conversations/${room.id}/drafts`).attach('file', PNG, name).expect(201);
  return result.body.data.draft;
}

async function send(actor, room, names) {
  const drafts = await Promise.all(names.map((name) => upload(actor, room, name)));
  const result = await as(actor, 'post', '/api/v1/messages').send({
    conversationId: room.id,
    idempotencyKey: randomUUID(),
    attachments: drafts.map(({ id }) => ({ draftId: id })),
  }).expect(201);
  return result.body.data.message;
}

describe('Conversation media', () => {
  it('pages tied times, never exposes provider identifiers, and follows current channel membership', async () => {
    const [owner, peer, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
    const room = await createConversation([{ userId: owner.user.id }, { userId: peer.user.id }]);
    const another = await createConversation([{ userId: owner.user.id }]);
    const older = await send(owner, room, ['early.png']);
    const newer = await send(owner, room, ['later-a.png', 'later-b.png']);
    await send(owner, another, ['not-this-room.png']);
    await upload(owner, room, 'draft.png');
    await as(outsider, 'get', route(room)).expect(404);
    const first = await as(peer, 'get', route(room)).query({ limit: 1, type: 'image' }).expect(200).expect('Cache-Control', 'private, no-store');
    expect(first.body.data.files[0].messageId).toBe(newer.id);
    const second = await as(peer, 'get', route(room)).query({ ...first.body.data.nextPage, limit: 1, type: 'image' }).expect(200);
    const third = await as(peer, 'get', route(room)).query({ ...second.body.data.nextPage, limit: 1, type: 'image' }).expect(200);
    const files = [first, second, third].flatMap((response) => response.body.data.files);
    expect(new Set(files.map((file) => file.id)).size).toBe(3);
    expect(third.body.data.nextPage).toBeNull();
    expect(files[2].messageId).toBe(older.id);
    for (const file of files) {
      expect(file.url).toBe(`/api/v1/media/attachments/${file.id}/content`);
      expect(file).not.toHaveProperty('publicId');
      expect(file).not.toHaveProperty('draftId');
    }
    await as(peer, 'get', files[0].url).expect(200);
    await as(owner, 'delete', `/api/v1/messages/${newer.id}/everyone`).expect(200);
    const current = await as(peer, 'get', route(room)).expect(200);
    expect(current.body.data.files.map((file) => file.filename)).toEqual(['early.png']);
    await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: peer.user.id, conversationId: room.id } } });
    await as(peer, 'get', route(room)).expect(404);
    await as(peer, 'get', files[2].url).expect(404);
  });

  it('requires enabled private media, authentication and a valid complete page boundary', async () => {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    await request(app).get(route(room)).expect(401);
    await as(owner, 'get', route(room)).query({ limit: 51 }).expect(400);
    await as(owner, 'get', route(room)).query({ cursor: 'missing-date' }).expect(400);
    await as(owner, 'get', route(room)).query({ type: 'unknown' }).expect(400);
    env.PRIVATE_MEDIA_LOCAL_ENABLED = false;
    await as(owner, 'get', route(room)).expect(404);
  });
});
