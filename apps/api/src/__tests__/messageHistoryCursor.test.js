import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

function getHistory(actor, conversationId, query) {
  return request(app).get(`/api/v1/messages/conversation/${conversationId}`)
    .query(query).set('Authorization', `Bearer ${actor.token}`);
}

describe('Stable message history pages', () => {
  it('returns every tied message once, including after deleting the boundary row', async () => {
    const sender = await createTestUser();
    const thread = await createConversation([{ userId: sender.user.id }]);
    const createdAt = new Date('2026-12-28T09:00:00.000Z');
    const ids = ['tied_01', 'tied_02', 'tied_03', 'tied_04', 'tied_05'];
    await prisma.message.createMany({ data: ids.map((id) => ({
      id, createdAt, senderId: sender.user.id, conversationId: thread.id, content: 'Synthetic message',
    })) });
    const first = (await getHistory(sender, thread.id, { limit: 2 }).expect(200)).body.data;
    expect(first.messages.map(({ id }) => id)).toEqual(ids.slice(3));
    expect(first.pagination.nextCursorId).toBe('tied_04');
    await prisma.message.delete({ where: { id: first.pagination.nextCursorId } });
    const second = (await getHistory(sender, thread.id, {
      limit: 2, cursor: first.pagination.nextCursor, cursorId: first.pagination.nextCursorId,
    }).expect(200)).body.data;
    expect(second.messages.map(({ id }) => id)).toEqual(ids.slice(1, 3));
    const third = (await getHistory(sender, thread.id, {
      limit: 2, cursor: second.pagination.nextCursor, cursorId: second.pagination.nextCursorId,
    }).expect(200)).body.data;
    expect(third.messages.map(({ id }) => id)).toEqual(ids.slice(0, 1));
    expect(third.pagination.nextCursorId).toBeNull();
  });

  it('keeps timestamp-only clients compatible and disallows a tie-breaker without its timestamp', async () => {
    const sender = await createTestUser();
    const thread = await createConversation([{ userId: sender.user.id }]);
    await getHistory(sender, thread.id, { cursor: '2026-12-28T09:00:00.000Z' }).expect(200);
    await getHistory(sender, thread.id, { cursorId: 'detached-cursor' }).expect(400);
  });
});
