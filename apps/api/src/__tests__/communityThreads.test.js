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

const req = (actor, verb, path) => request(app)[verb](`/api/v1${path}`).set('Authorization', `Bearer ${actor.token}`);
const thread = (actor, room, root) => req(actor, 'get', `/messages/conversation/${room.id}/threads/${root.id}`);
const message = (actor, room, text, replyTo) => req(actor, 'post', '/messages').send({
  conversationId: room.id, content: text, ...(replyTo && { replyTo }),
});

async function fixtures() {
  const [owner, newcomer] = await Promise.all([createTestUser(), createTestUser()]);
  const { community } = (await req(owner, 'post', '/communities').send({ name: 'Fixture', visibility: 'public' }).expect(201)).body.data;
  const makeRoom = async (name) =>
    (await req(owner, 'post', `/communities/${community.id}/channels`).send({ name }).expect(201)).body.data.channel;
  const room = await makeRoom('Topic');
  const { message: root } = (await message(owner, room, 'First question').expect(201)).body.data;
  return { owner, newcomer, community, room, root, makeRoom };
}

it('scopes a thread to enrolled channel members and the selected parent', async () => {
  const { owner, newcomer, community, room, root, makeRoom } = await fixtures();
  const otherRoom = await makeRoom('Unrelated room');
  const { message: reply } = (await message(owner, room, 'First answer', root.id).expect(201)).body.data;
  await message(owner, room, 'Follow-up to answer', reply.id).expect(201);
  await message(owner, room, 'Unrelated message').expect(201);
  await thread(newcomer, room, root).expect(404);
  await thread(owner, otherRoom, root).expect(404);
  await req(newcomer, 'post', `/communities/${community.id}/join`).expect(200);
  await thread(newcomer, room, root).expect(404);
  await req(newcomer, 'post', `/communities/${community.id}/channels/${room.id}/join`).expect(200);
  const read = await thread(newcomer, room, root).expect(200).expect('Cache-Control', 'private, no-store');
  expect(read.body.data.replies.map(({ content }) => content)).toEqual(['First answer']);
  expect(read.body.data.root.content).toBe('First question');
  expect(read.body.data.next).toBeNull();
  expect(read.body.data.root).not.toHaveProperty('audit');
  env.COMMUNITIES_ENABLED = false;
  await thread(owner, room, root).expect(404);
});

it('paginates equal-time replies and redacts deleted bodies even when legacy data still has content', async () => {
  const { owner, room, root } = await fixtures();
  const timestamp = new Date('2026-01-01T00:00:00.000Z');
  await prisma.message.createMany({ data: Array.from({ length: 28 }, (_, index) => ({
    id: `fixture_reply_${String(index).padStart(2, '0')}`,
    content: index === 0 ? 'Must be redacted' : `Answer ${index}`,
    isDeleted: index === 0, createdAt: timestamp, replyToId: root.id, conversationId: room.id, senderId: owner.user.id,
  })) });
  const first = (await thread(owner, room, root).expect(200)).body.data;
  expect(first.replies).toHaveLength(25);
  expect(first.replies[0]).toMatchObject({ isDeleted: true, content: '', attachmentCount: 0 });
  const second = (await thread(owner, room, root).query(first.next).expect(200)).body.data;
  expect(second.replies).toHaveLength(3);
  expect(new Set([...first.replies, ...second.replies].map(({ id }) => id)).size).toBe(28);
  expect(second.next).toBeNull();
  await thread(owner, room, root).query({ after: 'not-a-date', afterId: 'a' }).expect(400);
});
