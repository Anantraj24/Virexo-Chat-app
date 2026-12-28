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
