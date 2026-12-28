import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma, sendMessage } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

it('limits announcement posting to managers without affecting incoming reads or direct messages', async () => {
  const [owner, admin, mod, member] = await Promise.all(Array.from({ length: 4 }, () => createTestUser()));
  const group = await createConversation([
    { userId: owner.user.id, role: 'owner' }, { userId: admin.user.id, role: 'admin' },
    { userId: mod.user.id, role: 'moderator' }, { userId: member.user.id },
  ]);
  const direct = await createConversation([{ userId: owner.user.id }, { userId: member.user.id }], 'direct');
  const as = (actor, method, path) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
  const policy = (actor, value) => as(actor, 'patch', `/api/v1/conversations/${group.id}`).send({ announcementOnly: value });
  await policy(admin, true).expect(403);
  await policy(owner, 'true').expect(400);

  const initial = await sendMessage(member.token, group.id, 'Before restriction');
  expect(initial.status).toBe(201);
  await policy(owner, true).expect(200);
  await as(member, 'get', `/api/v1/messages/conversation/${group.id}`).expect(200);
  const duplicate = await as(member, 'post', '/api/v1/messages').send({
    conversationId: group.id, content: 'No new group post',
  }).expect(403);
  expect(duplicate.body.error.code).toBe('ANNOUNCEMENT_POSTING_RESTRICTED');
  expect((await sendMessage(mod.token, group.id, 'No moderator post')).status).toBe(403);
  expect((await sendMessage(admin.token, group.id, 'Official update')).status).toBe(201);
  const source = await sendMessage(member.token, direct.id, 'Direct chat unaffected');
  expect(source.status).toBe(201);
  await as(member, 'post', `/api/v1/messages/${source.body.data.message.id}/forward`)
    .send({ conversationId: group.id }).expect(403);
  expect(await prisma.message.count({ where: { conversationId: group.id } })).toBe(2);
  await policy(owner, false).expect(200);
  expect((await sendMessage(member.token, group.id, 'Posting restored')).status).toBe(201);
});
