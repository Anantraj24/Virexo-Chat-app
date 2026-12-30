import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());
const report = (actor, data) => request(app).post('/api/v1/reports')
  .set('Authorization', `Bearer ${actor.token}`).send({ reason: 'spam', ...data });

it('does not disclose private message or conversation existence to non-members or revoked members', async () => {
  const [a, b, outsider] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  const message = await prisma.message.create({ data: { senderId: a.user.id, conversationId: room.id, content: 'Synthetic report target' } });
  for (const [field, id] of [['reportedConversationId', room.id], ['reportedMessageId', message.id]]) {
    const hidden = await report(outsider, { [field]: id }).expect(404);
    const missing = await report(outsider, { [field]: 'missing-synthetic-id' }).expect(404);
    expect(hidden.body.error.code).toBe(missing.body.error.code);
    expect(hidden.body.error.message).toBe(missing.body.error.message);
    await report(b, { [field]: id }).expect(201);
  }
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: b.user.id, conversationId: room.id } } });
  await report(b, { reportedConversationId: room.id }).expect(404);
  await report(b, { reportedMessageId: message.id }).expect(404);
  expect(await prisma.report.count()).toBe(2);
});
it('serializes duplicate pending reports across concurrent authenticated requests', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const results = await Promise.all(Array.from({ length: 4 }, () => report(a, { reportedUserId: b.user.id })));
  expect(results.map(res => res.status).sort()).toEqual([200, 200, 200, 201]);
  expect(new Set(results.map(res => res.body.data.report.id)).size).toBe(1);
  expect(await prisma.report.count()).toBe(1);
});
it('rejects multiple, malformed and deleted targets and invalid input without creating reports', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  const deleted = await prisma.message.create({ data: { senderId: b.user.id, conversationId: room.id, isDeleted: true } });
  for (const data of [{}, { reportedUserId: b.user.id, reportedConversationId: room.id },
    { reportedUserId: { equals: b.user.id } }, { reportedUserId: b.user.id, reason: 'unrelated' },
    { reportedUserId: b.user.id, description: 'a'.repeat(2001) }]) await report(a, data).expect(400);
  await report(a, { reportedMessageId: deleted.id }).expect(404);
  expect(await prisma.report.count()).toBe(0);
});
