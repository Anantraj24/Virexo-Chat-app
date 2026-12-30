import { afterAll, beforeEach, expect, it } from 'vitest';
import { triggerNotification } from '../controllers/notificationController.js';
import { app, request, cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

async function fixture() {
  const [owner, peer, outsider] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: owner.user.id }, { userId: peer.user.id }]);
  const route = `/api/v1/conversations/${room.id}/notification-preference`;
  const get = (account) => request(app).get(route).set('Authorization', `Bearer ${account.token}`);
  const put = (account, body) => request(app).put(route).set('Authorization', `Bearer ${account.token}`).send(body);
  return { owner, peer, outsider, room, get, put };
}

it('creates only a private member preference, is idempotent, validates input and denies outsiders', async () => {
  const f = await fixture();
  const initial = await f.get(f.peer).expect(200);
  expect(initial.headers['cache-control']).toBe('private, no-store');
  expect(initial.body.data).toEqual({ muted: false });
  await f.get(f.outsider).expect(404);
  await f.put(f.outsider, { muted: true }).expect(404);
  for (const body of [{}, { muted: 'false' }, { muted: true, userId: f.owner.user.id }]) {
    await f.put(f.peer, body).expect(400);
  }
  const results = await Promise.all(Array.from({ length: 3 }, () => f.put(f.peer, { muted: true }).expect(200)));
  expect(results.every(result => result.body.data.muted)).toBe(true);
  expect(await prisma.conversationMute.count()).toBe(1);
  expect((await f.get(f.peer).expect(200)).body.data.muted).toBe(true);
  expect((await f.get(f.owner).expect(200)).body.data.muted).toBe(false);
  const details = await request(app).get(`/api/v1/conversations/${f.room.id}`)
    .set('Authorization', `Bearer ${f.owner.token}`).expect(200);
  expect(JSON.stringify(details.body)).not.toContain('mute');
  await f.put(f.peer, { muted: false }).expect(200);
  await f.put(f.peer, { muted: false }).expect(200);
  expect(await prisma.conversationMute.count()).toBe(0);
});

it('suppresses new private message-derived notices while muted but leaves administrative notices and history intact', async () => {
  const f = await fixture();
  const msg = await prisma.message.create({ data: { conversationId: f.room.id, senderId: f.owner.user.id, content: 'Synthetic' } });
  const notify = () => triggerNotification({ recipientId: f.peer.user.id, actorId: f.owner.user.id,
    entityId: msg.id, entityModel: 'Message', type: 'mention', content: 'Synthetic mention' });
  const first = await notify();
  expect(first).not.toBeNull();
  await f.put(f.peer, { muted: true }).expect(200);
  expect(await notify()).toBeNull();
  const group = await triggerNotification({ recipientId: f.peer.user.id, actorId: f.owner.user.id,
    entityId: f.room.id, entityModel: 'Conversation', type: 'role_change', content: 'Synthetic admin notice' });
  expect(group).not.toBeNull();
  expect(await prisma.notification.count()).toBe(2);
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: f.peer.user.id, conversationId: f.room.id } } });
  expect(await prisma.conversationMute.count()).toBe(0);
  await f.get(f.peer).expect(404);
  await f.put(f.peer, { muted: false }).expect(404);
  await prisma.conversationMember.create({ data: { userId: f.peer.user.id, conversationId: f.room.id } });
  expect((await f.get(f.peer).expect(200)).body.data.muted).toBe(false);
});
