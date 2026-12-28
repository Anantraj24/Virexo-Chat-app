import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma, sendMessage } from './testSetup.js';

const previous = env.SAVED_MESSAGES_ENABLED;
beforeEach(async () => {
  await cleanCollections();
  env.SAVED_MESSAGES_ENABLED = true;
});
afterAll(async () => {
  env.SAVED_MESSAGES_ENABLED = previous;
  await prisma.$disconnect();
});

const api = (actor, verb, path) => request(app)[verb](`/api/v1/messages${path}`).set('Authorization', `Bearer ${actor.token}`);
async function fixture() {
  const [sender, recipient, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: sender.user.id }, { userId: recipient.user.id }]);
  const result = await sendMessage(sender.token, room.id, 'Synthetic message to bookmark');
  expect(result.status).toBe(201);
  return { sender, recipient, outsider, room, message: result.body.data.message };
}

describe('Private saved messages', () => {
  it('is default-off and requires a valid session', async () => {
    const actor = await createTestUser();
    env.SAVED_MESSAGES_ENABLED = false;
    await api(actor, 'get', '/saved').expect(404).expect('Cache-Control', 'private, no-store');
    env.SAVED_MESSAGES_ENABLED = true;
    await request(app).get('/api/v1/messages/saved').expect(401);
  });

  it('isolates the bookmark per account and forbids saving from an unrelated room', async () => {
    const { sender, recipient, outsider, message } = await fixture();
    const path = `/${message.id}/save`;
    await api(outsider, 'put', path).expect(404);
    const attempts = await Promise.all([api(sender, 'put', path), api(sender, 'put', path)]);
    expect(attempts.map((response) => response.status)).toEqual([200, 200]);
    expect(attempts[0].body.data.savedAt).toBe(attempts[1].body.data.savedAt);
    expect((await api(recipient, 'get', '/saved').expect(200)).body.data.saved).toEqual([]);
    await api(recipient, 'put', path).expect(200);
    expect((await api(sender, 'get', '/saved').expect(200)).body.data.saved[0].message.id).toBe(message.id);
    await api(sender, 'delete', path).expect(204);
    await api(sender, 'delete', path).expect(204);
    expect((await api(sender, 'get', '/saved').expect(200)).body.data.saved).toEqual([]);
    expect((await api(recipient, 'get', '/saved').expect(200)).body.data.saved[0].message.content).toBe(message.content);
  });

  it('does not expose messages after they are deleted or membership is revoked', async () => {
    const { sender, recipient, room, message } = await fixture();
    const other = await sendMessage(sender.token, room.id, 'A second saved message');
    await api(recipient, 'put', `/${message.id}/save`).expect(200);
    await api(recipient, 'put', `/${other.body.data.message.id}/save`).expect(200);
    await api(sender, 'delete', `/${message.id}/everyone`).expect(200);
    let rows = (await api(recipient, 'get', '/saved').expect(200)).body.data.saved;
    expect(rows.map((item) => item.message.id)).toEqual([other.body.data.message.id]);
    await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: recipient.user.id, conversationId: room.id } } });
    rows = (await api(recipient, 'get', '/saved').expect(200)).body.data.saved;
    expect(rows).toEqual([]);
    await api(recipient, 'put', `/${other.body.data.message.id}/save`).expect(404);
  });

  it('paginates bookmarks with the same timestamp without skipping either result', async () => {
    const { sender, room, message } = await fixture();
    const next = await sendMessage(sender.token, room.id, 'The next bookmark');
    const ids = [message.id, next.body.data.message.id];
    const createdAt = new Date('2026-01-01T10:00:00.000Z');
    await prisma.savedMessage.createMany({ data: ids.map((messageId) => ({ userId: sender.user.id, messageId, createdAt })) });
    const first = (await api(sender, 'get', '/saved?limit=1').expect(200)).body.data;
    expect(first.pagination.hasNextPage).toBe(true);
    const tail = (await api(sender, 'get', `/saved?limit=1&cursor=${encodeURIComponent(first.pagination.nextCursor)}&cursorId=${first.pagination.nextCursorId}`).expect(200)).body.data;
    expect([first.saved[0].message.id, tail.saved[0].message.id].sort()).toEqual(ids.sort());
    expect(tail.pagination.hasNextPage).toBe(false);
  });
});
