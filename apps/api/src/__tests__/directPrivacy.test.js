import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(async () => {
  await cleanCollections();
  await prisma.communitySpace.deleteMany();
});
afterAll(() => prisma.$disconnect());

const open = (sender, recipient) => request(app).post('/api/v1/conversations/direct')
  .set('Authorization', `Bearer ${sender.token}`).send({ recipientId: recipient.user.id });
const update = (actor, allowDirectMessages) => request(app).patch('/api/v1/users/privacy')
  .set('Authorization', `Bearer ${actor.token}`).send({ allowDirectMessages }).expect(200);

it('blocks new incoming direct chats but keeps an existing authorized pair accessible', async () => {
  const [a, b, c] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  const initial = (await open(a, b).expect(201)).body.data;
  await update(b, 'none');
  expect((await open(a, b).expect(200)).body.data.conversation.id).toBe(initial.conversation.id);
  expect((await open(c, b).expect(403)).body.error.code).toBe('DIRECT_MESSAGE_RESTRICTED');
  expect(await prisma.conversation.count({ where: { type: 'direct' } })).toBe(1);
  const outgoing = await open(b, c).expect(201);
  expect(outgoing.body.data.conversation.members.map(row => row.userId).sort()).toEqual([b.user.id, c.user.id].sort());
});

it('requires shared community channel and community membership for legacy friends preference', async () => {
  const [a, b, c] = await Promise.all([createTestUser(), createTestUser(), createTestUser()]);
  await update(b, 'friends');
  await createConversation([{ userId: a.user.id }, { userId: b.user.id }]);
  await open(a, b).expect(403); // A sender-created ordinary group is not sufficient.
  const community = await prisma.communitySpace.create({ data: {
    name: 'Synthetic privacy community',
    members: { create: [{ userId: a.user.id, role: 'owner' }, { userId: b.user.id }, { userId: c.user.id }] },
  } });
  const shared = await createConversation([{ userId: a.user.id }, { userId: b.user.id }, { userId: c.user.id }],
    'group', { communityId: community.id });
  await open(a, b).expect(201);
  await prisma.communitySpaceMember.delete({ where: { communityId_userId: { communityId: community.id, userId: c.user.id } } });
  await open(c, b).expect(403); // A stale channel row is not a valid community membership.
  await prisma.communitySpaceMember.create({ data: { communityId: community.id, userId: c.user.id } });
  await prisma.communityBan.create({ data: { communityId: community.id, userId: c.user.id } });
  await open(c, b).expect(403); // A stale member row must not override a ban.
  await prisma.communityBan.delete({ where: { communityId_userId: { communityId: community.id, userId: c.user.id } } });
  await prisma.conversationMember.delete({ where: { userId_conversationId: { userId: c.user.id, conversationId: shared.id } } });
  await open(c, b).expect(403); // Shared community alone is not a shared channel.
  expect(await prisma.conversation.count({ where: { type: 'direct' } })).toBe(1);
});

it('serializes simultaneous reciprocal direct creation into one pair', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const results = await Promise.all([open(a, b), open(b, a), open(a, b)]);
  expect(results.map(row => row.status).sort()).toEqual([200, 200, 201]);
  expect(new Set(results.map(row => row.body.data.conversation.id)).size).toBe(1);
  const rooms = await prisma.conversation.findMany({ where: { type: 'direct' }, include: { members: true } });
  expect(rooms).toHaveLength(1);
  expect(rooms[0].members.map(row => row.userId).sort()).toEqual([a.user.id, b.user.id].sort());
});

it('rejects creation after a committed concurrent privacy restriction', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  let pending;
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: b.user.id }, data: { privacySettings: { allowDirectMessages: 'none' } } });
    // Launch the request while the recipient update remains uncommitted.
    pending = open(a, b).then(result => result);
    await new Promise(resolve => setTimeout(resolve, 80));
  });
  const result = await pending;
  expect(result.status).toBe(403);
  expect(result.body.error.code).toBe('DIRECT_MESSAGE_RESTRICTED');
  expect(await prisma.conversation.count({ where: { type: 'direct' } })).toBe(0);
});

it('rejects unavailable and suspended recipient accounts without creating a direct row', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser({ accountStatus: 'suspended' })]);
  await open(a, b).expect(403);
  await open(a, { user: { id: 'missing_account' } }).expect(404);
  await open(a, a).expect(400);
  expect(await prisma.conversation.count({ where: { type: 'direct' } })).toBe(0);
});

it('merges concurrent partial privacy changes without reverting a direct restriction', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const patch = data => request(app).patch('/api/v1/users/privacy')
    .set('Authorization', `Bearer ${b.token}`).send(data);
  const results = await Promise.all([patch({ allowDirectMessages: 'none' }), patch({ showOnlineStatus: false })]);
  expect(results.map(row => row.status)).toEqual([200, 200]);
  const row = await prisma.user.findUnique({ where: { id: b.user.id } });
  expect(row.privacySettings).toMatchObject({ allowDirectMessages: 'none', showOnlineStatus: false });
  await open(a, b).expect(403);
});
