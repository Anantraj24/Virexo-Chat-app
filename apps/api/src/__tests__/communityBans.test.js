import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const initial = env.COMMUNITIES_ENABLED;
const root = '/api/v1/communities';
beforeEach(async () => {
  await cleanCollections();
  await prisma.communitySpace.deleteMany();
  env.COMMUNITIES_ENABLED = true;
});
afterAll(async () => {
  env.COMMUNITIES_ENABLED = initial;
  await prisma.$disconnect();
});
const as = (actor, method, path = '', base = root) =>
  request(app)[method](base + path).set('Authorization', `Bearer ${actor.token}`);
const create = async (owner, visibility = 'public') =>
  (await as(owner, 'post').send({ name: 'Moderation fixture', visibility }).expect(201)).body.data.community;
const channel = async (owner, space) =>
  (await as(owner, 'post', `/${space.id}/channels`).send({ name: 'Discussion' }).expect(201)).body.data.channel;
const ban = (owner, space, member) => as(owner, 'post', `/${space.id}/bans/${member.user.id}`);

it('removes channel access, blocks rejoin, and preserves an unrelated direct conversation', async () => {
  const [owner, member, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const space = await create(owner);
  const room = await channel(owner, space);
  const direct = await createConversation([{ userId: member.user.id }, { userId: outsider.user.id }], 'direct');
  await as(member, 'post', `/${space.id}/join`).expect(200);
  await as(member, 'post', `/${space.id}/channels/${room.id}/join`).expect(200);
  await as(member, 'get', `/${space.id}/members`).expect(404);
  const memberList = await as(owner, 'get', `/${space.id}/members`).expect(200);
  expect(memberList.body.data.members.map(({ userId }) => userId)).toEqual(expect.arrayContaining([owner.user.id, member.user.id]));
  await ban(outsider, space, member).expect(404);
  await ban(owner, space, owner).expect(400);
  await ban(owner, space, member).expect(204);
  await ban(owner, space, member).expect(204);
  await as(member, 'get', `/${space.id}/channels`).expect(404);
  await as(member, 'post', `/${space.id}/join`).expect(404);
  await as(member, 'get', `/${room.id}`, '/api/v1/conversations').expect(403);
  await as(member, 'get', `/${direct.id}`, '/api/v1/conversations').expect(200);
  const list = await as(owner, 'get', `/${space.id}/members`).query({ banned: 'true' }).expect(200);
  expect(list.body.data.members).toEqual([{ userId: member.user.id, role: 'banned', user: { username: member.user.username } }]);
  await as(owner, 'delete', `/${space.id}/bans/${member.user.id}`).expect(204);
  await as(member, 'get', `/${space.id}/channels`).expect(404);
  await as(member, 'post', `/${space.id}/join`).expect(200);
  const accessible = await as(member, 'get', `/${space.id}/channels`).expect(200);
  expect(accessible.body.data.channels[0]).toMatchObject({ id: room.id, joined: false });
});

it('requires ownership transfer before a ban and leaves all memberships intact on failure', async () => {
  const [owner, member] = await Promise.all([createTestUser(), createTestUser()]);
  const space = await create(owner);
  const room = await channel(owner, space);
  await as(member, 'post', `/${space.id}/join`).expect(200);
  await as(member, 'post', `/${space.id}/channels/${room.id}/join`).expect(200);
  await prisma.conversationMember.update({
    where: { userId_conversationId: { userId: member.user.id, conversationId: room.id } },
    data: { role: 'owner' },
  });
  await ban(owner, space, member).expect(409);
  expect(await prisma.communityBan.count()).toBe(0);
  await as(member, 'get', `/${room.id}`, '/api/v1/conversations').expect(200);
});

it('prevents a private community invitation from admitting a removed account', async () => {
  const [owner, member] = await Promise.all([createTestUser(), createTestUser()]);
  const space = await create(owner, 'private');
  const invite = () => as(owner, 'post', `/${space.id}/invitations`).send({ username: member.user.username });
  const { code } = (await invite().expect(201)).body.data.invite;
  await as(member, 'post', '/invitations/accept').send({ code }).expect(200);
  await ban(owner, space, member).expect(204);
  await invite().expect(404);
  await as(member, 'get', `/${space.id}`).expect(404);
  await as(member, 'post', '/invitations/accept').send({ code }).expect(404);
});

it('keeps a racing public rejoin and room enrollment from surviving a ban', async () => {
  const [owner, member] = await Promise.all([createTestUser(), createTestUser()]);
  const space = await create(owner);
  const room = await channel(owner, space);
  await as(member, 'post', `/${space.id}/join`).expect(200);
  const [banned, ...races] = await Promise.all([
    ban(owner, space, member),
    as(member, 'post', `/${space.id}/join`),
    as(member, 'post', `/${space.id}/channels/${room.id}/join`),
  ]);
  expect(banned.status).toBe(204);
  for (const response of races) expect([200, 404]).toContain(response.status);
  expect(await prisma.communitySpaceMember.count({ where: { communityId: space.id, userId: member.user.id } })).toBe(0);
  expect(await prisma.conversationMember.count({ where: { conversationId: room.id, userId: member.user.id } })).toBe(0);
});
