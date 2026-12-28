import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

it('allows moderators to remove members but not managers, peers, or change any role', async () => {
  const [owner, admin, moderator, otherModerator, member] = await Promise.all(Array.from({ length: 5 }, () => createTestUser()));
  const group = await createConversation([
    { userId: owner.user.id, role: 'owner' }, { userId: admin.user.id, role: 'admin' },
    { userId: moderator.user.id }, { userId: otherModerator.user.id }, { userId: member.user.id },
  ]);
  const base = `/api/v1/conversations/${group.id}/members`;
  const as = (actor, method, path) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);
  const setRole = (actor, target, role) => as(actor, 'patch', `${base}/${target.user.id}/role`).send({ role });
  const remove = (actor, target) => as(actor, 'delete', `${base}/${target.user.id}`);

  await setRole(owner, moderator, 'moderator').expect(200);
  await setRole(owner, moderator, 'moderator').expect(200);
  await setRole(owner, otherModerator, 'moderator').expect(200);
  await setRole(admin, member, 'moderator').expect(403);
  await setRole(moderator, member, 'admin').expect(403);
  await remove(member, moderator).expect(403);
  await remove(moderator, owner).expect(403);
  await remove(moderator, admin).expect(403);
  await remove(moderator, otherModerator).expect(403);
  await remove(moderator, member).expect(200);
  await remove(admin, moderator).expect(200);
  await remove(owner, admin).expect(200);
  const remaining = await prisma.conversationMember.findMany({ where: { conversationId: group.id } });
  expect(remaining.map(({ role }) => role).sort()).toEqual(['moderator', 'owner']);

  const events = await prisma.groupModerationEvent.findMany({
    where: { conversationId: group.id },
    select: { action: true, actorId: true, targetId: true, previousRole: true, newRole: true },
  });
  expect(events).toHaveLength(5);
  expect(events).toEqual(expect.arrayContaining([
    { action: 'role_assigned', actorId: owner.user.id, targetId: moderator.user.id, previousRole: 'member', newRole: 'moderator' },
    { action: 'member_removed', actorId: moderator.user.id, targetId: member.user.id, previousRole: 'member', newRole: null },
  ]));
  await prisma.user.delete({ where: { id: member.user.id } });
  const removal = await prisma.groupModerationEvent.findFirst({
    where: { conversationId: group.id, actorId: moderator.user.id, action: 'member_removed' },
  });
  expect(removal.targetId).toBeNull();
});
