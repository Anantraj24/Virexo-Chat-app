import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createTestUser, prisma } from './testSetup.js';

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
const req = (actor, method, path) => request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${actor.token}`);
const route = (room) => `/conversations/${room.id}/polls`;

async function setup(announcementOnly = false) {
  const [owner, member, other] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const { community } = (await req(owner, 'post', '/communities').send({ name: 'Poll fixture', visibility: 'public' }).expect(201)).body.data;
  const { channel } = (await req(owner, 'post', `/communities/${community.id}/channels`).send({ name: 'Poll room', announcementOnly }).expect(201)).body.data;
  await req(member, 'post', `/communities/${community.id}/join`).expect(200);
  await req(member, 'post', `/communities/${community.id}/channels/${channel.id}/join`).expect(200);
  return { owner, member, other, channel };
}

const payload = { question: 'Which day?', options: ['Monday', 'Friday'] };
const vote = (actor, room, poll, optionId) => req(actor, 'put', `${route(room)}/${poll.id}/vote`).send({ optionId });

it('preserves announcement posting permissions and lets enrolled readers vote', async () => {
  const { owner, member, other, channel } = await setup(true);
  await req(other, 'get', route(channel)).expect(404);
  await req(member, 'post', route(channel)).send(payload).expect(403);
  const { poll } = (await req(owner, 'post', route(channel)).send(payload).expect(201)).body.data;
  await vote(other, channel, poll, poll.options[0].id).expect(404);
  const { poll: voted } = (await vote(member, channel, poll, poll.options[1].id).expect(200)).body.data;
  expect(voted.selectedOptionId).toBe(poll.options[1].id);
  expect(voted.options.map(({ votes }) => votes)).toEqual([0, 1]);
  const view = await req(owner, 'get', route(channel)).expect(200);
  expect(view.body.data.polls[0].selectedOptionId).toBeNull();
  expect(JSON.stringify(view.body)).not.toContain(member.user.id);
});

it('counts one vote per member, supports changes, and refuses votes after an authorized close', async () => {
  const { owner, member, channel } = await setup();
  const { poll } = (await req(owner, 'post', route(channel)).send(payload).expect(201)).body.data;
  const repeated = await Promise.all([vote(member, channel, poll, poll.options[0].id), vote(member, channel, poll, poll.options[0].id)]);
  expect(repeated.map(({ status }) => status)).toEqual([200, 200]);
  expect(await prisma.communityPollVote.count({ where: { pollId: poll.id } })).toBe(1);
  await vote(member, channel, poll, poll.options[1].id).expect(200);
  await req(member, 'post', `${route(channel)}/${poll.id}/close`).expect(403);
  const close = await req(owner, 'post', `${route(channel)}/${poll.id}/close`).expect(200);
  expect(close.body.data.poll.closedAt).not.toBeNull();
  expect(close.body.data.poll.options.map(({ votes }) => votes)).toEqual([0, 1]);
  await vote(member, channel, poll, poll.options[0].id).expect(409);
});

it('rejects invalid questions or duplicate options and keeps option references scoped to the poll', async () => {
  const { owner, member, channel } = await setup();
  await req(owner, 'post', route(channel)).send({ ...payload, options: ['Same', 'same'] }).expect(400);
  const p1 = (await req(owner, 'post', route(channel)).send(payload).expect(201)).body.data.poll;
  const p2 = (await req(owner, 'post', route(channel)).send(payload).expect(201)).body.data.poll;
  await vote(member, channel, p1, p2.options[0].id).expect(404);
  env.COMMUNITIES_ENABLED = false;
  await req(owner, 'get', route(channel)).expect(404);
});
