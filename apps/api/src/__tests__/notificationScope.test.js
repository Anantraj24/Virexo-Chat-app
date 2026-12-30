import { afterAll, beforeEach, expect, it } from 'vitest';
import { triggerNotification } from '../controllers/notificationController.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

async function fixture() {
  const [a, b, c] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  const msg = await prisma.message.create({ data: { conversationId: room.id, senderId: a.user.id, content: 'Synthetic text' } });
  const notify = (recipientId = b.user.id, type = 'mention') => triggerNotification({
    recipientId, actorId: a.user.id, type, entityId: msg.id, entityModel: 'Message', content: 'Synthetic notification',
  });
  return { a, b, c, room, msg, notify };
}
it('honors explicit mention opt-out and malformed historical settings without preventing existing reply notices', async () => {
  const f = await fixture();
  for (const notificationSettings of [{ notifyOnMention: false }, { notifyOnMention: 'false' }, 'invalid', false]) {
    await prisma.user.update({ where: { id: f.b.user.id }, data: { notificationSettings } });
    expect(await f.notify()).toBeNull();
  }
  expect(await prisma.notification.count()).toBe(0);
  expect(await f.notify(f.b.user.id, 'message_reply')).not.toBeNull();
  await prisma.user.update({ where: { id: f.b.user.id }, data: { notificationSettings: '{}' } });
  expect(await f.notify()).not.toBeNull();
  expect(await prisma.notification.count()).toBe(2);
});
it('rejects nonmembers, removed members, deleted messages and suspended recipients', async () => {
  const f = await fixture();
  expect(await f.notify(f.c.user.id)).toBeNull();
  await prisma.user.update({ where: { id: f.b.user.id }, data: { accountStatus: 'suspended' } });
  expect(await f.notify()).toBeNull();
  await prisma.user.update({ where: { id: f.b.user.id }, data: { accountStatus: 'active' } });
  await prisma.message.update({ where: { id: f.msg.id }, data: { isDeleted: true } });
  expect(await f.notify()).toBeNull();
  await prisma.message.update({ where: { id: f.msg.id }, data: { isDeleted: false } });
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: f.b.user.id, conversationId: f.room.id } } });
  expect(await f.notify()).toBeNull();
  expect(await prisma.notification.count()).toBe(0);
});
it('creates exactly one unread notification for concurrent identical events', async () => {
  const f = await fixture();
  const results = await Promise.all(Array.from({ length: 4 }, () => f.notify()));
  expect(results.every(Boolean)).toBe(true);
  expect(new Set(results.map(item => item.id)).size).toBe(1);
  expect(await prisma.notification.count()).toBe(1);
});

it('requires live conversation membership for group events as well as message events', async () => {
  const f = await fixture();
  const event = (recipientId, type) => triggerNotification({
    recipientId, actorId: f.a.user.id, type, entityId: f.room.id, entityModel: 'Conversation', content: 'Synthetic group event',
  });
  expect(await event(f.c.user.id, 'group_invite')).toBeNull();
  expect(await event(f.b.user.id, 'group_invite')).not.toBeNull();
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: f.b.user.id, conversationId: f.room.id } } });
  expect(await event(f.b.user.id, 'role_change')).toBeNull();
  expect(await prisma.notification.count()).toBe(1);
});

it('allows simultaneous cross-account notifications without conflicting foreign-key locks', async () => {
  const f = await fixture();
  const otherMessage = await prisma.message.create({ data: { conversationId: f.room.id, senderId: f.b.user.id, content: 'Synthetic reply' } });
  const [first, second] = await Promise.all([
    f.notify(),
    triggerNotification({ recipientId: f.a.user.id, actorId: f.b.user.id, type: 'mention',
      entityId: otherMessage.id, entityModel: 'Message', content: 'Synthetic cross notification' }),
  ]);
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect(await prisma.notification.count()).toBe(2);
});

it('suppresses delayed direct message notices after a block without altering shared-group notices', async () => {
  const f = await fixture();
  const direct = await createConversation([{ userId: f.a.user.id }, { userId: f.b.user.id }], 'direct');
  const message = await prisma.message.create({ data: { conversationId: direct.id, senderId: f.a.user.id, content: 'Delayed synthetic fixture' } });
  await prisma.directContactBlock.create({ data: { ownerId: f.b.user.id, peerId: f.a.user.id } });
  expect(await triggerNotification({ recipientId: f.b.user.id, actorId: f.a.user.id, entityId: message.id,
    entityModel: 'Message', type: 'mention', content: 'Synthetic direct alert' })).toBeNull();
  expect(await f.notify()).not.toBeNull();
});
