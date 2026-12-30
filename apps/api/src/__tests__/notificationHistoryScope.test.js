import { afterAll, beforeEach, expect, it } from 'vitest';
import { app, request, cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

async function fixture() {
  const [recipient, actor, outsider] = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
  const room = await createConversation([{ userId: recipient.user.id }, { userId: actor.user.id }]);
  const message = await prisma.message.create({ data: { conversationId: room.id, senderId: actor.user.id, content: 'Synthetic' } });
  const seed = (entityId, entityModel, extra = {}) => prisma.notification.create({ data: {
    recipientId: recipient.user.id, actorId: actor.user.id, type: 'message_reply',
    entityId, entityModel, content: 'Private synthetic notice', ...extra,
  } });
  const messageNotice = await seed(message.id, 'Message');
  const roomNotice = await seed(room.id, 'Conversation', { type: 'group_invite' });
  const get = (path = '', owner = recipient) => request(app).get('/api/v1/notifications' + path)
    .set('Authorization', `Bearer ${owner.token}`);
  const post = (path, owner = recipient) => request(app).post('/api/v1/notifications' + path)
    .set('Authorization', `Bearer ${owner.token}`);
  return { recipient, actor, outsider, room, message, messageNotice, roomNotice, seed, get, post };
}

it('hides deleted targets and live membership loss from both lists and counts; hidden mutations disclose nothing', async () => {
  const f = await fixture();
  const listed = await f.get().expect(200);
  expect(listed.headers['cache-control']).toBe('private, no-store');
  expect(listed.body.data.notifications.map(n => n.id).sort()).toEqual([f.messageNotice.id, f.roomNotice.id].sort());
  expect(listed.body.data.unreadCount).toBe(2);
  expect(listed.body.data.notifications[0].actor).not.toHaveProperty('status');
  const outsider = await f.get('', f.outsider).expect(200);
  expect(outsider.body.data.notifications).toEqual([]);
  await f.post('/' + f.roomNotice.id + '/read', f.outsider).expect(404);
  await prisma.message.update({ where: { id: f.message.id }, data: { isDeleted: true } });
  expect((await f.get().expect(200)).body.data.notifications.map(n => n.id)).toEqual([f.roomNotice.id]);
  expect((await f.get('/unread-count').expect(200)).body.data.unreadCount).toBe(1);
  await f.post('/' + f.messageNotice.id + '/read').expect(404);
  await f.post('/mark-all-read').expect(200);
  expect((await prisma.notification.findUnique({ where: { id: f.messageNotice.id } })).isRead).toBe(false);
  expect((await prisma.notification.findUnique({ where: { id: f.roomNotice.id } })).isRead).toBe(true);
  await prisma.conversationMember.delete({ where: { userId_conversationId: {
    userId: f.recipient.user.id, conversationId: f.room.id,
  } } });
  expect((await f.get().expect(200)).body.data.notifications).toEqual([]);
  expect((await f.get('/unread-count').expect(200)).body.data.unreadCount).toBe(0);
  await f.post('/' + f.roomNotice.id + '/read').expect(404);
  await f.post('/not-a-real-id/read').expect(404);
  expect(await prisma.notification.count()).toBe(2);
});

it('does not resurrect historical notices on a new membership or expose orphan/unknown polymorphic targets', async () => {
  const f = await fixture();
  await f.seed('missing', 'Message');
  await f.seed(f.room.id, 'Unknown');
  await prisma.conversationMember.delete({ where: { userId_conversationId: {
    userId: f.recipient.user.id, conversationId: f.room.id,
  } } });
  const joinedAt = new Date(Math.max(+f.messageNotice.createdAt, +f.roomNotice.createdAt) + 1000);
  await prisma.conversationMember.create({ data: {
    userId: f.recipient.user.id, conversationId: f.room.id, joinedAt,
  } });
  // A new notice after rejoining is visible; existing ones remain inaccessible.
  const fresh = await f.seed(f.room.id, 'Conversation', { createdAt: new Date(+joinedAt + 1000) });
  const data = (await f.get().expect(200)).body.data;
  expect(data.notifications.map(n => n.id)).toEqual([fresh.id]);
  expect(data.unreadCount).toBe(1);
  expect((await f.get('/unread-count').expect(200)).body.data.unreadCount).toBe(1);
  await f.post('/' + f.roomNotice.id + '/read').expect(404);
});

it('pairs equal-time pagination and strictly bounds malformed filters', async () => {
  const f = await fixture();
  const createdAt = new Date(Math.max(+f.messageNotice.createdAt, +f.roomNotice.createdAt) + 1000);
  await prisma.notification.updateMany({ data: { createdAt } });
  const all = (await f.get('?limit=2').expect(200)).body.data;
  expect(all.notifications).toHaveLength(2);
  expect(all.pagination.hasNextPage).toBe(false);
  const page1 = (await f.get('?limit=1').expect(200)).body.data;
  expect(page1.pagination.hasNextPage).toBe(true);
  const page2 = (await f.get('?limit=1&cursor=' + encodeURIComponent(page1.pagination.nextCursor) +
    '&cursorId=' + page1.pagination.nextCursorId).expect(200)).body.data;
  expect(page1.notifications.concat(page2.notifications).map(n => n.id)).toEqual(all.notifications.map(n => n.id));
  expect(page2.pagination.hasNextPage).toBe(false);
  for (const query of ['?limit=0', '?limit=101', '?limit=1.1', '?cursor=bad', '?cursorId=missing']) {
    await f.get(query).expect(400);
  }
});
