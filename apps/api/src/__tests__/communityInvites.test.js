import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';

const original = env.COMMUNITIES_ENABLED;
const root = '/api/v1/communities';
beforeEach(async () => {
  await cleanCollections();
  await prisma.communitySpace.deleteMany();
  env.COMMUNITIES_ENABLED = true;
});
afterAll(async () => {
  env.COMMUNITIES_ENABLED = original;
  await prisma.$disconnect();
});

const as = (actor, method, path = '') => request(app)[method](root + path).set('Authorization', `Bearer ${actor.token}`);
const accept = (actor, code) => as(actor, 'post', '/invitations/accept').send({ code });
const make = async (actor) => (await as(actor, 'post').send({ name: 'Private fixture' }).expect(201)).body.data.community;
const issue = (owner, space, recipient) => as(owner, 'post', `/${space.id}/invitations`).send({ username: recipient.user.username });

it('only allows the owner to create and inspect exact-account invitations', async () => {
  const [owner, invitee, outsider] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const space = await make(owner);
  env.COMMUNITIES_ENABLED = false;
  await issue(owner, space, invitee).expect(404);
  env.COMMUNITIES_ENABLED = true;
  await issue(outsider, space, invitee).expect(404);
  const { invite } = (await issue(owner, space, invitee).expect(201).expect('Cache-Control', 'private, no-store')).body.data;
  expect(invite.code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const active = await as(owner, 'get', `/${space.id}/invitations`).expect(200);
  expect(active.body.data.invites).toEqual([{ id: invite.id, expiresAt: invite.expiresAt, recipient: { username: invitee.user.username } }]);
  const row = await prisma.communityInvite.findUnique({ where: { id: invite.id } });
  expect(row.codeHash).not.toBe(invite.code);
  await as(invitee, 'get', `/${space.id}`).expect(404);
  await as(outsider, 'get', `/${space.id}/invitations`).expect(404);
  await accept(outsider, invite.code).expect(404);
});

it('admits only the intended account once, then keeps channel enrollment separate', async () => {
  const [owner, invitee] = await Promise.all([createTestUser(), createTestUser()]);
  const space = await make(owner);
  const { channel } = (await as(owner, 'post', `/${space.id}/channels`).send({ name: 'Member chat' }).expect(201)).body.data;
  const { invite } = (await issue(owner, space, invitee).expect(201)).body.data;
  const both = await Promise.all([accept(invitee, invite.code), accept(invitee, invite.code)]);
  expect(both.map(({ status }) => status).sort()).toEqual([200, 404]);
  const admitted = both.find(({ status }) => status === 200).body.data.community;
  expect(admitted).toMatchObject({ id: space.id, viewerRole: 'member' });
  const channels = await as(invitee, 'get', `/${space.id}/channels`).expect(200);
  expect(channels.body.data.channels).toEqual([{ ...channel, joined: false }]);
  await as(invitee, 'post', `/${space.id}/channels/${channel.id}/join`).expect(200);
});

it('supports rotation, expiry, and owner revocation without exposing the private space', async () => {
  const [owner, invitee] = await Promise.all([createTestUser(), createTestUser()]);
  const space = await make(owner);
  const one = (await issue(owner, space, invitee).expect(201)).body.data.invite;
  const two = (await issue(owner, space, invitee).expect(201)).body.data.invite;
  expect(two.id).toBe(one.id);
  await accept(invitee, one.code).expect(404);
  await prisma.communityInvite.update({ where: { id: two.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
  await accept(invitee, two.code).expect(404);
  const three = (await issue(owner, space, invitee).expect(201)).body.data.invite;
  await as(owner, 'delete', `/${space.id}/invitations/${three.id}`).expect(204);
  await accept(invitee, three.code).expect(404);
  await as(invitee, 'get', `/${space.id}`).expect(404);
});
