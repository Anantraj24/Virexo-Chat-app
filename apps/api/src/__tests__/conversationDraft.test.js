import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma, signupUser } from './testSetup.js';

const originalFlag = env.DRAFT_SYNC_ENABLED;
beforeEach(async () => {
  await cleanCollections();
  env.DRAFT_SYNC_ENABLED = true;
});
afterAll(async () => {
  env.DRAFT_SYNC_ENABLED = originalFlag;
  await prisma.$disconnect();
});

const get = (token, id) => request(app).get(`/api/v1/conversations/${id}/draft`).set('Authorization', `Bearer ${token}`);
const put = (token, id, data) => request(app).put(`/api/v1/conversations/${id}/draft`)
  .set('Authorization', `Bearer ${token}`).send(data);

describe('Private draft synchronization', () => {
  it('is default-off, requires authentication, and validates strict mutation inputs', async () => {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    env.DRAFT_SYNC_ENABLED = false;
    await get(owner.token, room.id).expect(404).expect('Cache-Control', 'private, no-store');
    await put(owner.token, room.id, {}).expect(404);
    env.DRAFT_SYNC_ENABLED = true;
    await request(app).get(`/api/v1/conversations/${room.id}/draft`).expect(401);
    const { body: { data: { draft } } } = await get(owner.token, room.id).expect(200);
    for (const changes of [
      { revision: -1 }, { body: 'x'.repeat(2001) }, { body: {} }, { userId: owner.user.id },
      { scope: {} }, { body: 'a\u0000b' }, { revision: 2147483647 },
    ]) {
      const response = await put(owner.token, room.id, { ...draft, body: 'test', ...changes }).expect(400);
      expect(response.body.error.code).toBe('INVALID_DRAFT');
    }
    expect(await prisma.conversationDraft.count()).toBe(0);
  });

  it('syncs between two signed-in sessions without sharing drafts with other members', async () => {
    const identity = 'draft_' + randomUUID().slice(0, 8);
    const password = 'SyntheticPassword123!';
    const owner = await signupUser(identity, `${identity}@example.test`, password);
    expect(owner.response.status).toBe(201);
    const login = await request(app).post('/api/v1/auth/login').send({ identifier: identity, password }).expect(200);
    const secondToken = login.body.data.accessToken;
    const [peer, outsider] = await Promise.all([createTestUser(), createTestUser()]);
    const room = await createConversation([{ userId: owner.user.id }, { userId: peer.user.id }]);
    const starter = (await get(owner.token, room.id).expect(200)).body.data.draft;
    expect(starter).toEqual({ scope: expect.any(String), revision: 0, body: null });
    const update = { ...starter, body: 'Draft for this account only' };

    const saved = (await put(owner.token, room.id, update).expect(200)).body.data.draft;
    expect(saved).toEqual({ ...update, revision: 1 });
    expect((await put(secondToken, room.id, update).expect(200)).body.data.draft).toEqual(saved);
    expect((await get(secondToken, room.id).expect(200).expect('Cache-Control', 'private, no-store')).body.data.draft).toEqual(saved);
    const peerDraft = (await get(peer.token, room.id).expect(200)).body.data.draft;
    expect(peerDraft).toMatchObject({ body: null, revision: 0 });
    expect(peerDraft.scope).not.toBe(starter.scope);
    const conflict = await put(peer.token, room.id, update).expect(409);
    expect(conflict.body.error.code).toBe('DRAFT_CONFLICT');
    expect(JSON.stringify(conflict.body)).not.toContain(update.body);
    await get(outsider.token, room.id).expect(403);
    await put(outsider.token, room.id, update).expect(403);

    expect((await put(secondToken, room.id, { ...saved, body: null }).expect(200)).body.data.draft)
      .toEqual({ ...saved, revision: 2, body: null });
    await put(owner.token, room.id, { ...saved, body: 'Stale resurrection' }).expect(409);
    expect((await get(owner.token, room.id).expect(200)).body.data.draft.body).toBeNull();
    expect(await prisma.message.count()).toBe(0);
  });

  it('clears an empty draft with a tombstone and prevents scope reuse after membership changes', async () => {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    const first = (await get(owner.token, room.id).expect(200)).body.data.draft;
    expect((await put(owner.token, room.id, first).expect(200)).body.data.draft).toEqual({ ...first, revision: 1 });
    await put(owner.token, room.id, { ...first, body: 'Stale text' }).expect(409);
    await prisma.conversationMember.delete({ where: { id: first.scope } });
    expect(await prisma.conversationDraft.count()).toBe(0);
    await get(owner.token, room.id).expect(403);
    await prisma.conversationMember.create({ data: { userId: owner.user.id, conversationId: room.id } });
    await put(owner.token, room.id, { ...first, body: 'Old membership text' }).expect(409);
    expect((await get(owner.token, room.id).expect(200)).body.data.draft).toEqual({
      scope: expect.not.stringMatching(new RegExp(first.scope)), body: null, revision: 0,
    });
  });

  it('serializes conflicting writes to the same revision', async () => {
    const owner = await createTestUser();
    const room = await createConversation([{ userId: owner.user.id }]);
    const first = (await get(owner.token, room.id).expect(200)).body.data.draft;
    const attempts = await Promise.all(['first text', 'second text'].map((body) => put(owner.token, room.id, { ...first, body })));
    expect(attempts.map((response) => response.status).sort()).toEqual([200, 409]);
    const accepted = attempts.find((response) => response.status === 200).body.data.draft;
    expect((await get(owner.token, room.id).expect(200)).body.data.draft).toEqual(accepted);
    expect(accepted.revision).toBe(1);
  });
});
