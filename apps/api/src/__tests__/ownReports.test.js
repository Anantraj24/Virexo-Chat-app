import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());
const history = (actor, query = '') => request(app).get('/api/v1/reports' + query).set('Authorization', `Bearer ${actor.token}`);

it('lists only own report outcomes with stable bounded pagination and no private target or moderation details', async () => {
  const [a, b, outsider] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  const message = await prisma.message.create({ data: { senderId: b.user.id, conversationId: room.id, content: 'Private synthetic message' } });
  const createdAt = new Date('2025-01-01T00:00:00Z');
  await prisma.report.createMany({ data: [
    { id: 'report-a', reporterId: a.user.id, reportedUserId: b.user.id, reason: 'spam', status: 'resolved', createdAt },
    { id: 'report-b', reporterId: a.user.id, reportedMessageId: message.id, reason: 'other', createdAt, moderatorNotes: 'Sensitive moderator notes', description: 'Private account description' },
    { id: 'report-c', reporterId: a.user.id, reportedConversationId: room.id, reason: 'harassment', createdAt },
    { id: 'report-other', reporterId: outsider.user.id, reportedUserId: b.user.id, reason: 'spam', createdAt },
  ] });
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: a.user.id, conversationId: room.id } } });
  const first = await history(a, '?limit=2').expect(200).expect('Cache-Control', 'private, no-store');
  expect(first.body.data.reports.map(row => row.id)).toEqual(['report-c', 'report-b']);
  expect(first.body.data.reports.map(row => row.type)).toEqual(['conversation', 'message']);
  expect(first.body.data.next).toBe('report-b');
  const payload = JSON.stringify(first.body);
  for (const forbidden of [message.id, room.id, 'Sensitive moderator notes', 'Private account description', 'reportedMessageId', 'reporterId', 'report-other']) expect(payload).not.toContain(forbidden);
  const second = await history(a, '?limit=2&before=report-b').expect(200);
  expect(second.body.data.reports).toEqual([expect.objectContaining({ id: 'report-a', type: 'user', status: 'resolved' })]);
  expect(second.body.data.next).toBeNull();
  expect((await history(outsider).expect(200)).body.data.reports.map(row => row.id)).toEqual(['report-other']);
  const foreign = await history(outsider, '?before=report-a').expect(404);
  const missing = await history(outsider, '?before=missing').expect(404);
  expect(foreign.body.error.code).toBe(missing.body.error.code);
});
it('rejects unauthenticated access and malformed page parameters', async () => {
  const a = await createTestUser();
  await request(app).get('/api/v1/reports').expect(401);
  for (const query of ['?limit=0', '?limit=51', '?limit=1.5', '?limit=2&limit=3', '?before=']) await history(a, query).expect(400);
  expect((await history(a).expect(200)).body.data).toEqual({ reports: [], next: null });
});
