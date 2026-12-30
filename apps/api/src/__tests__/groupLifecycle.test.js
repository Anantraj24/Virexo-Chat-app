import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());
const as = (actor, method, path) => request(app)[method](`/api/v1/conversations${path}`)
  .set('Authorization', `Bearer ${actor.token}`);
const transfer = (actor, room, target) => as(actor, 'post', `/${room.id}/transfer-ownership`).send({ newOwnerId: target.user.id });
const members = room => prisma.conversationMember.findMany({ where: { conversationId: room.id } });

it('serializes competing ownership transfers without granting two owners', async () => {
  const [owner, a, b] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id, role: 'owner' }, { userId: a.user.id }, { userId: b.user.id }]);
  const replies = await Promise.all([transfer(owner, room, a), transfer(owner, room, b)]);
  expect(replies.map(row => row.status).sort()).toEqual([200, 403]);
  const rows = await members(room);
  expect(rows.filter(row => row.role === 'owner')).toHaveLength(1);
  expect(rows.find(row => row.userId === owner.user.id).role).toBe('admin');
});

it('keeps exactly one owner when owner leave competes with transfer', async () => {
  const [owner, a, b] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id, role: 'owner' }, { userId: a.user.id, role: 'admin' }, { userId: b.user.id }]);
  const [leave, moved] = await Promise.all([as(owner, 'post', `/${room.id}/leave`), transfer(owner, room, b)]);
  expect(leave.status).toBe(200);
  expect([200, 403]).toContain(moved.status);
  const rows = await members(room);
  expect(rows.map(row => row.userId).sort()).toEqual([a.user.id, b.user.id].sort());
  expect(rows.filter(row => row.role === 'owner')).toHaveLength(1);
});

it('deletes an empty regular group after concurrent explicit leaves', async () => {
  const [owner, a] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id, role: 'owner' }, { userId: a.user.id }]);
  const replies = await Promise.all([as(owner, 'post', `/${room.id}/leave`), as(a, 'post', `/${room.id}/leave`)]);
  expect(replies.map(row => row.status)).toEqual([200, 200]);
  expect(await prisma.conversation.findUnique({ where: { id: room.id } })).toBeNull();
});

it('blocks group lifecycle changes against a direct pair', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }], 'direct');
  await as(a, 'post', `/${room.id}/leave`).expect(400);
  await as(a, 'post', `/${room.id}/transfer-ownership`).send({ newOwnerId: b.user.id }).expect(400);
  expect(await members(room)).toHaveLength(2);
});

it('serializes duplicate additions and keeps the same manager-only role replacement policy for PUT', async () => {
  const [owner, a, b] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: owner.user.id, role: 'owner' }, { userId: a.user.id }]);
  const add = () => as(owner, 'post', `/${room.id}/members`).send({ memberIds: [b.user.id] });
  const replies = await Promise.all([add(), add()]);
  expect(replies.map(row => row.status).sort()).toEqual([200, 400]);
  expect((await members(room)).filter(row => row.userId === b.user.id)).toHaveLength(1);
  const rolePath = `/${room.id}/members/${b.user.id}/role`;
  await as(a, 'put', rolePath).send({ role: 'moderator' }).expect(403);
  await as(owner, 'put', rolePath).send({ role: 'moderator' }).expect(200);
  await as(owner, 'put', rolePath).send({ role: 'moderator' }).expect(200);
  expect(await prisma.groupModerationEvent.count({ where: { conversationId: room.id, action: 'role_assigned' } })).toBe(1);
});
