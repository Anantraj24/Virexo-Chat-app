import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

beforeEach(() => cleanCollections());
afterAll(() => prisma.$disconnect());

const requestAs = (token, path) => request(app).get(path).set('Authorization', `Bearer ${token}`);

describe('Scoped presence and public payload privacy', () => {
  async function accounts() {
    const viewer = await createTestUser({ username: 'presence_viewer' });
    const peer = await createTestUser({
      username: 'presence_peer', status: 'online', lastSeen: new Date('2026-01-01T12:00:00Z'),
      privacySettings: { showOnlineStatus: false, showLastSeen: false },
    });
    const conversation = await createConversation([
      { userId: viewer.user.id, role: 'member' }, { userId: peer.user.id, role: 'member' },
    ], 'direct');
    return { viewer, peer, conversation };
  }

  it('omits hidden raw timestamps from direct presence, both search routes and public profile', async () => {
    const { viewer, peer, conversation } = await accounts();
    const data = (await requestAs(viewer.token, `/api/v1/conversations/${conversation.id}/presence`).expect(200)).body.data;
    expect(data).toEqual({ status: null, lastSeen: null });
    const profile = (await requestAs(viewer.token, `/api/v1/users/${peer.user.id}`).expect(200)).body.data.user;
    const users = (await requestAs(viewer.token, '/api/v1/users/search?q=presence_peer').expect(200)).body.data.users;
    const search = (await requestAs(viewer.token, '/api/v1/search/users?q=presence_peer').expect(200)).body.data.users;
    for (const candidate of [profile, users[0], search[0]]) {
      expect(candidate.id).toBe(peer.user.id);
      expect(candidate).not.toHaveProperty('status');
      expect(candidate).not.toHaveProperty('lastSeen');
      expect(candidate).not.toHaveProperty('passwordHash');
      expect(candidate).not.toHaveProperty('updatedAt');
    }
    // Malformed legacy settings must not reveal presence or make the profile endpoint fail.
    await prisma.user.update({ where: { id: peer.user.id }, data: { privacySettings: 'invalid-json' } });
    const malformed = (await requestAs(viewer.token, `/api/v1/users/${peer.user.id}`).expect(200)).body.data.user;
    expect(malformed).not.toHaveProperty('lastSeen');
    expect(malformed).not.toHaveProperty('status');
  });

  it('fails closed when Redis is configured but no authoritative presence connection exists', async () => {
    const { viewer, peer, conversation } = await accounts();
    await prisma.user.update({ where: { id: peer.user.id }, data: {
      privacySettings: { showOnlineStatus: true, showLastSeen: true },
    } });
    const original = env.SOCKET_REDIS_URL;
    try {
      env.SOCKET_REDIS_URL = 'redis://127.0.0.1:1'; // No transport initialized; never connects.
      const data = (await requestAs(viewer.token, `/api/v1/conversations/${conversation.id}/presence`).expect(200)).body.data;
      expect(data).toEqual({ status: null, lastSeen: null });
      const profile = (await requestAs(viewer.token, `/api/v1/users/${peer.user.id}`).expect(200)).body.data.user;
      expect(profile).not.toHaveProperty('lastSeen');
      expect(profile).not.toHaveProperty('status');
    } finally {
      env.SOCKET_REDIS_URL = original;
    }
  });

  it('does not leak raw presence through message history, search or notification actors', async () => {
    const { viewer, peer, conversation } = await accounts();
    const sent = await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${peer.token}`)
      .send({ conversationId: conversation.id, content: 'presence privacy fixture' }).expect(201);
    expect(sent.body.data.message.sender).not.toHaveProperty('status');
    const history = (await requestAs(viewer.token, `/api/v1/messages/conversation/${conversation.id}`).expect(200)).body.data.messages;
    const search = (await requestAs(viewer.token, '/api/v1/search/messages?q=presence%20privacy%20fixture').expect(200)).body.data.messages;
    for (const messages of [history, search]) {
      expect(messages).toHaveLength(1);
      expect(messages[0].sender.id).toBe(peer.user.id);
      expect(messages[0].sender).not.toHaveProperty('status');
      expect(messages[0].sender).not.toHaveProperty('lastSeen');
    }
    await prisma.notification.create({ data: {
      recipientId: viewer.user.id, actorId: peer.user.id, type: 'message_reply', entityId: sent.body.data.message.id,
      entityModel: 'Message', content: 'synthetic notification',
    } });
    const list = (await requestAs(viewer.token, '/api/v1/notifications').expect(200)).body.data.notifications;
    const notification = list.find(item => item.content === 'synthetic notification');
    expect(notification.actor.id).toBe(peer.user.id);
    expect(notification.actor).not.toHaveProperty('status');
    expect(notification.actor).not.toHaveProperty('lastSeen');
  });

  it('uses single-instance connection counts rather than stale stored online flags', async () => {
    const { viewer, peer, conversation } = await accounts();
    await prisma.user.update({ where: { id: peer.user.id }, data: {
      privacySettings: { showOnlineStatus: true, showLastSeen: true },
    } });
    const scoped = (await requestAs(viewer.token, `/api/v1/conversations/${conversation.id}/presence`).expect(200)).body.data;
    expect(scoped).toEqual({ status: 'offline', lastSeen: '2026-01-01T12:00:00.000Z' });
    const profile = (await requestAs(viewer.token, `/api/v1/users/${peer.user.id}`).expect(200)).body.data.user;
    expect(profile.status).toBe('offline');
    expect(profile.lastSeen).toBe(scoped.lastSeen);
  });

});

it('hides direct presence snapshots for either participant while a directed block remains', async () => {
  const [a, b] = await Promise.all([createTestUser(), createTestUser()]);
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }], 'direct');
  const route = `/api/v1/conversations/${room.id}/presence`;
  expect((await requestAs(a.token, route).expect(200)).body.data.lastSeen).not.toBeNull();
  await prisma.directContactBlock.create({ data: { ownerId: b.user.id, peerId: a.user.id } });
  for (const actor of [a, b]) expect((await requestAs(actor.token, route).expect(200)).body.data).toEqual({ status: null, lastSeen: null });
  await prisma.directContactBlock.deleteMany({ where: { ownerId: b.user.id } });
  expect((await requestAs(a.token, route).expect(200)).body.data.lastSeen).not.toBeNull();
});
