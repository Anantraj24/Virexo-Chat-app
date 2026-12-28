import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

function send(actor, conversationId, content, idempotencyKey) {
  return request(app).post('/api/v1/messages')
    .set('Authorization', `Bearer ${actor.token}`)
    .send({ conversationId, content, idempotencyKey });
}

describe('Message send retry contract', () => {
  it('commits one message and one audit for simultaneous retries, then returns it after a lost response', async () => {
    const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
    const thread = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
    const key = 'same-client-send';
    const same = await Promise.all(Array.from({ length: 3 }, () => send(a, thread.id, 'A message', key)));
    expect(same.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const id = same[0].body.data.message.id;
    expect(same.every((r) => r.body.data.message.id === id)).toBe(true);
    const replay = await send(a, thread.id, 'A message', key).expect(200);
    expect(replay.body.data.isExisting).toBe(true);
    expect(replay.body.data.message.id).toBe(id);
    const rows = await prisma.message.findMany({ where: { conversationId: thread.id }, include: { audit: true, readBy: true } });
    expect(rows).toHaveLength(1);
    expect(rows[0].audit).not.toBeNull();
    expect(rows[0].readBy).toHaveLength(1);
    expect((await prisma.conversation.findUnique({ where: { id: thread.id } })).lastMessageId).toBe(id);
  });

  it('uses separate retry identities per conversation and sender', async () => {
    const [a, b, c] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
    const t1 = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
    const t2 = await createConversation([{ userId: a.user.id }, { userId: c.user.id }]);
    const key = 'same-client-key';
    const m1 = await send(a, t1.id, 'First thread', key).expect(201);
    const m2 = await send(a, t2.id, 'Second thread', key).expect(201);
    const m3 = await send(b, t1.id, 'Another sender', key).expect(201);
    expect(new Set([m1, m2, m3].map((r) => r.body.data.message.id)).size).toBe(3);
    const replay = await send(a, t2.id, 'Second thread', key).expect(200);
    expect(replay.body.data.message.id).toBe(m2.body.data.message.id);
  });
});
