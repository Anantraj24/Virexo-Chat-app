import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma, sendMessage } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

it('scopes reply references to the same conversation and forwarding to a visible source', async () => {
  const [a, b, c] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  const other = await createConversation([{ userId: a.user.id }, { userId: c.user.id }]);
  const original = await sendMessage(a.token, room.id, 'Synthetic source');
  expect(original.status).toBe(201);
  const id = original.body.data.message.id;
  const post = (actor, suffix = '') => request(app).post('/api/v1/messages' + suffix).set('Authorization', `Bearer ${actor.token}`);
  await post(b).send({ conversationId: room.id, content: 'Same conversation reply', replyTo: id }).expect(201);
  await post(a).send({ conversationId: other.id, content: 'Different conversation', replyTo: id }).expect(404);
  await post(c).send({ conversationId: other.id, content: 'Standard message', forwardedFrom: id }).expect(404);
  await post(c, `/${id}/forward`).send({ conversationId: other.id }).expect(404);
  expect(await prisma.message.count({ where: { conversationId: other.id } })).toBe(0);
  const forwarded = await post(a, `/${id}/forward`).send({ conversationId: other.id }).expect(201);
  const updated = await prisma.conversation.findUnique({ where: { id: other.id } });
  expect(updated.lastMessageId).toBe(forwarded.body.data.message.id);
});
