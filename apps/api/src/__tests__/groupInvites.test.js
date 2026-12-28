import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

const root = '/api/v1/conversations';
const originalFlag = env.GROUP_INVITES_ENABLED;
const as = (actor, method, path) => request(app)[method](path).set('Authorization', `Bearer ${actor.token}`);

beforeEach(async () => {
  await cleanCollections();
  env.GROUP_INVITES_ENABLED = true;
});
afterAll(async () => {
  env.GROUP_INVITES_ENABLED = originalFlag;
  await prisma.$disconnect();
});

async function fixture() {
  const [owner, admin, member, recipient, outsider] = await Promise.all(Array.from({ length: 5 }, () => createTestUser()));
  const room = await createConversation([
    { userId: owner.user.id, role: 'owner' },
    { userId: admin.user.id, role: 'admin' },
    { userId: member.user.id, role: 'member' },
  ]);
  return { room, owner, admin, member, recipient, outsider };
}
const issue = (actor, room, recipient) => as(actor, 'post', `${root}/${room.id}/invitations`).send({ recipientId: recipient.user.id });
const accept = (actor, code) => as(actor, 'post', `${root}/invitations/accept`).send({ code });

describe('Account-bound group invitations', () => {
  it('is disabled by default and refuses non-managers', async () => {
    const { room, owner, member, recipient, outsider } = await fixture();
    env.GROUP_INVITES_ENABLED = false;
    await issue(owner, room, recipient).expect(404);
    env.GROUP_INVITES_ENABLED = true;
    await issue(member, room, recipient).expect(403);
    await issue(outsider, room, recipient).expect(404);
    expect(await prisma.groupInvite.count()).toBe(0);
  });

  it('protects the code, binds it to one account and accepts no more than once concurrently', async () => {
    const { room, admin, recipient, outsider } = await fixture();
    const { body } = await issue(admin, room, recipient).expect(201).expect('Cache-Control', 'private, no-store');
    const { id, code } = body.data.invite;
    expect(code.length).toBe(43);
    expect((await prisma.groupInvite.findUnique({ where: { id } })).codeHash).not.toBe(code);
    await as(recipient, 'get', `${root}/${room.id}`).expect(403);
    await accept(outsider, code).expect(404);

    const outcomes = await Promise.all([accept(recipient, code), accept(recipient, code)]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 404]);
    expect(await prisma.conversationMember.count({ where: { conversationId: room.id, userId: recipient.user.id, role: 'member' } })).toBe(1);
    await as(recipient, 'get', `${root}/${room.id}`).expect(200);
    await as(outsider, 'get', `${root}/${room.id}`).expect(403);
  });

  it('rejects expired, rotated, revoked and superseded-manager invitations', async () => {
    const { room, owner, admin, recipient } = await fixture();
    const first = (await issue(owner, room, recipient).expect(201)).body.data.invite;
    await prisma.groupInvite.update({ where: { id: first.id }, data: { expiresAt: new Date(0) } });
    await accept(recipient, first.code).expect(404);
    const rotated = (await issue(owner, room, recipient).expect(201)).body.data.invite;
    const fresh = (await issue(admin, room, recipient).expect(201)).body.data.invite;
    await accept(recipient, rotated.code).expect(404);
    await prisma.conversationMember.update({ where: { userId_conversationId: { userId: admin.user.id, conversationId: room.id } }, data: { role: 'member' } });
    await accept(recipient, fresh.code).expect(404);
    const current = (await issue(owner, room, recipient).expect(201)).body.data.invite;
    await as(owner, 'delete', `${root}/${room.id}/invitations/${current.id}`).expect(204);
    await accept(recipient, current.code).expect(404);
  });
});
