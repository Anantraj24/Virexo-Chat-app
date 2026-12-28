import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';

const root = '/api/v1/communities';
const initial = env.COMMUNITIES_ENABLED;
beforeEach(async () => {
  await cleanCollections();
  await prisma.communitySpace.deleteMany();
  env.COMMUNITIES_ENABLED = true;
});
afterAll(async () => {
  env.COMMUNITIES_ENABLED = initial;
  await prisma.$disconnect();
});

const as = (actor, method, path = root) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
const create = (actor, data) => as(actor, 'post').send(data);

it('excludes private communities from discovery and detail unless the viewer is a member', async () => {
  const [owner, viewer] = await Promise.all([createTestUser(), createTestUser()]);
  const privateRoom = (await create(owner, { name: 'Private synthetic group' }).expect(201)).body.data.community;
  const publicRoom = (await create(owner, { name: 'Public synthetic group', visibility: 'public' }).expect(201)).body.data.community;
  expect(privateRoom.viewerRole).toBe('owner');
  const discovery = await as(viewer, 'get').expect(200).expect('Cache-Control', 'private, no-store');
  expect(discovery.body.data.communities.map(({ id }) => id)).toEqual([publicRoom.id]);
  await as(viewer, 'get', `${root}/${privateRoom.id}`).expect(404);
  await as(viewer, 'post', `${root}/${privateRoom.id}/join`).expect(404);
  await as(owner, 'get', `${root}/${privateRoom.id}`).expect(200);
  await as(viewer, 'get', `${root}/${publicRoom.id}`).expect(200);
});

it('joins one public membership concurrently without changing an owner role', async () => {
  const [owner, viewer] = await Promise.all([createTestUser(), createTestUser()]);
  const { id } = (await create(owner, { name: 'Open test group', visibility: 'public' }).expect(201)).body.data.community;
  const join = (actor) => as(actor, 'post', `${root}/${id}/join`).expect(200);
  const results = await Promise.all([join(viewer), join(viewer)]);
  expect(results.map((item) => item.body.data.community.viewerRole)).toEqual(['member', 'member']);
  expect((await join(owner)).body.data.community.viewerRole).toBe('owner');
  expect(await prisma.communitySpaceMember.count({ where: { communityId: id } })).toBe(2);
});

it('paginates the actor-scoped list and is default-off', async () => {
  const owner = await createTestUser();
  env.COMMUNITIES_ENABLED = false;
  await as(owner, 'get').expect(404);
  env.COMMUNITIES_ENABLED = true;
  await create(owner, { name: 'First owned space' }).expect(201);
  await create(owner, { name: 'Second owned space' }).expect(201);
  const a = await as(owner, 'get').query({ limit: '1' }).expect(200);
  const b = await as(owner, 'get').query({ limit: '1', cursor: a.body.data.nextCursor }).expect(200);
  expect(a.body.data.communities[0].id).not.toBe(b.body.data.communities[0].id);
  expect(b.body.data.nextCursor).toBeNull();
});

it('keeps channel metadata and history member-scoped and reuses the existing room ACL', async () => {
  const [owner, member, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const { id } = (await create(owner, { name: 'Public fixture', visibility: 'public' }).expect(201)).body.data.community;
  const routes = `${root}/${id}/channels`;
  const { channel } = (await as(owner, 'post', routes).send({ name: 'Release news', announcementOnly: true }).expect(201)).body.data;
  const { id: privateId } = (await create(owner, { name: 'Other private space' }).expect(201)).body.data.community;
  const path = `/api/v1/conversations/${channel.id}`;

  await as(outsider, 'get', routes).expect(404);
  await as(outsider, 'post', `${routes}/${channel.id}/join`).expect(404);
  await as(outsider, 'get', path).expect(403);
  await as(owner, 'post', `${path}/members`).send({ memberIds: [outsider.user.id] }).expect(403);
  await as(owner, 'post', `${root}/${privateId}/channels/${channel.id}/join`).expect(404);
  await as(member, 'post', `${root}/${id}/join`).expect(200);
  const { channels } = (await as(member, 'get', routes).expect(200)).body.data;
  expect(channels).toEqual([{ ...channel, joined: false }]);
  await as(member, 'get', path).expect(403);
  await as(member, 'post', routes).send({ name: 'Member channel' }).expect(403);
  const join = (actor) => as(actor, 'post', `${routes}/${channel.id}/join`).expect(200);
  await Promise.all([join(member), join(member)]);
  await join(owner);
  await as(member, 'get', path).expect(200);
  expect(await prisma.conversationMember.findMany({
    where: { conversationId: channel.id }, select: { role: true }, orderBy: { role: 'asc' },
  })).toEqual([{ role: 'member' }, { role: 'owner' }]);
  await as(owner, 'post', `${path}/leave`).expect(403);
  await as(member, 'post', `${path}/leave`).expect(200);
  await as(member, 'get', path).expect(403);
  await as(owner, 'get', path).expect(200);
});

it('rejects legacy standalone group invitations for managed channels', async () => {
  const [owner, viewer] = await Promise.all([createTestUser(), createTestUser()]);
  const { id } = (await create(owner, { name: 'Private fixture' }).expect(201)).body.data.community;
  const { channel } = (await as(owner, 'post', `${root}/${id}/channels`).send({ name: 'Private channel' }).expect(201)).body.data;
  const flag = env.GROUP_INVITES_ENABLED;
  env.GROUP_INVITES_ENABLED = true;
  try {
    await as(owner, 'post', `/api/v1/conversations/${channel.id}/invitations`).send({ recipientId: viewer.user.id }).expect(404);
    expect(await prisma.groupInvite.count({ where: { conversationId: channel.id } })).toBe(0);
  } finally { env.GROUP_INVITES_ENABLED = flag; }
});

it('enforces the per-community channel limit atomically', async () => {
  const owner = await createTestUser();
  const { id } = (await create(owner, { name: 'Bounded fixture' }).expect(201)).body.data.community;
  await prisma.conversation.createMany({
    data: Array.from({ length: 49 }, (_, index) => ({ communityId: id, type: 'group', name: `Fixture ${index}` })),
  });
  const add = () => as(owner, 'post', `${root}/${id}/channels`).send({ name: 'Last slot' });
  const replies = await Promise.all([add(), add()]);
  expect(replies.map((res) => res.status).sort()).toEqual([201, 409]);
  const { channels } = (await as(owner, 'get', `${root}/${id}/channels`).expect(200)).body.data;
  expect(channels).toHaveLength(50);
});
