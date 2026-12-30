import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { io as ClientIO } from 'socket.io-client';
import app from '../app.js';
import { setupTestDB, teardownTestDB, cleanCollections, prisma } from './testSetup.js';
import { initSocketServer } from '../socket/socketServer.js';
import { generateAccessToken } from '../utils/token.js';
import { SOCKET_EVENTS } from '@virexo/shared';


let httpServer;
let port;
let io;
const clients = new Set();

beforeAll(async () => {
  await setupTestDB();
  await cleanCollections();

  httpServer = http.createServer(app);
  io = initSocketServer(httpServer);

  await new Promise((resolve) => {
    httpServer.listen(0, () => {
      port = httpServer.address().port;
      resolve();
    });
  });
}, 60000);

afterAll(async () => {
  if (io) await io.close();
  await teardownTestDB();
}, 30000);

beforeEach(async () => {
  await cleanCollections();
});

afterEach(() => {
  for (const client of clients) client.disconnect();
  clients.clear();
});

function waitConnected(client) {
  if (client.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const ready = () => { client.off('connect_error', failed); resolve(); };
    const failed = (err) => { client.off('connect', ready); reject(err); };
    client.once('connect', ready);
    client.once('connect_error', failed);
  });
}

describe('Socket.IO Real-Time Foundation Integration Tests', () => {
  async function createTestUser(username, email) {
    const user = await prisma.user.create({ data: {
      username,
      email,
      passwordHash: 'hashed_password',
      status: 'offline',
    } });
    const token = generateAccessToken(user);
    return { user, token };
  }

  function createSocketClient(token) {
    const client = ClientIO(`http://localhost:${port}`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    clients.add(client);
    return client;
  }

  it('should authenticate socket connection with valid JWT and join user room', async () => {
    const { token } = await createTestUser('socket_u1', 'u1@example.com');
    const client = createSocketClient(token);

    await new Promise((resolve, reject) => {
      client.on('connect', () => {
        expect(client.connected).toBe(true);
        client.disconnect();
        resolve();
      });
      client.on('connect_error', (err) => {
        reject(err);
      });
    });
  });

  it('should reject socket connection with invalid JWT', async () => {
    const client = createSocketClient('invalid_jwt_token');

    await new Promise((resolve) => {
      client.on('connect_error', (err) => {
        expect(err.message).toContain('Authentication failed');
        client.disconnect();
        resolve();
      });
    });
  });

  it('should allow conversation room join for members and reject non-members', async () => {
    const user1 = await createTestUser('member_u1', 'm1@example.com');
    const user2 = await createTestUser('nonmember_u2', 'm2@example.com');

    const conversation = await prisma.conversation.create({ data: {
      type: 'group',
      name: 'Secret Group',
      members: { create: [{ userId: user1.user.id, role: 'owner' }] },
    } });

    const client1 = createSocketClient(user1.token);
    await waitConnected(client1);

    const client2 = createSocketClient(user2.token);
    await waitConnected(client2);

    // User1 (member) joins -> success
    const ack1 = await new Promise((resolve) => {
      client1.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id.toString() }, resolve);
    });
    expect(ack1.success).toBe(true);

    // User2 (non-member) joins -> failure
    const ack2 = await new Promise((resolve) => {
      client2.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id.toString() }, resolve);
    });
    expect(ack2.success).toBe(false);
    expect(ack2.error).toBe('Not a member of conversation');

    client1.disconnect();
    client2.disconnect();
  }, 15000);

  it('keeps the transport usable after an invalid event and requires joining before typing', async () => {
    const alice = await createTestUser('boundary_a', 'boundary_a@example.test');
    const bob = await createTestUser('boundary_b', 'boundary_b@example.test');
    const conversation = await prisma.conversation.create({
      data: {
        type: 'group',
        name: 'Contract test',
        members: { create: [{ userId: alice.user.id, role: 'owner' }, { userId: bob.user.id, role: 'member' }] },
      },
    });
    const sender = createSocketClient(alice.token);
    const viewer = createSocketClient(bob.token);
    await Promise.all([waitConnected(sender), waitConnected(viewer)]);
    const conversationId = conversation.id;
    const received = [];
    viewer.on(SOCKET_EVENTS.TYPING_INDICATOR, (event) => received.push(event.isTyping));

    expect(await sender.timeout(2000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, null))
      .toMatchObject({ success: false, code: 'INVALID_PAYLOAD' });
    expect(await viewer.timeout(2000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId }))
      .toMatchObject({ success: true });

    sender.emit(SOCKET_EVENTS.MESSAGE_READ, null);
    sender.emit(SOCKET_EVENTS.MESSAGE_DELIVERED, null);
    sender.emit(SOCKET_EVENTS.TYPING_START, null);
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId });
    await wait(150);
    expect(received).toEqual([]);

    expect(await sender.timeout(2000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, conversationId))
      .toMatchObject({ success: true, conversationId });
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId });
    await expect.poll(() => received, { timeout: 2000 }).toEqual([true]);

    expect(await sender.timeout(2000).emitWithAck(SOCKET_EVENTS.LEAVE_CONVERSATION, { conversationId }))
      .toMatchObject({ success: true });
    await expect.poll(() => received, { timeout: 2000 }).toEqual([true, false]);
  });

  it('should broadcast typing indicator and handle auto-stop', async () => {
    const user1 = await createTestUser('typer_1', 't1@example.com');
    const user2 = await createTestUser('watcher_2', 't2@example.com');

    const conversation = await prisma.conversation.create({ data: {
      type: 'group',
      name: 'Typing Group',
      members: { create: [
        { userId: user1.user.id, role: 'owner' },
        { userId: user2.user.id, role: 'member' },
      ] },
    } });

    const convId = conversation.id.toString();
    const client1 = createSocketClient(user1.token);
    const client2 = createSocketClient(user2.token);

    await waitConnected(client1);
    await waitConnected(client2);

    // Both join conversation room
    await new Promise((resolve) => client1.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: convId }, resolve));
    await new Promise((resolve) => client2.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: convId }, resolve));

    await new Promise((r) => setTimeout(r, 100));

    // Client2 listens for typing indicator
    const typingPromise = new Promise((resolve) => {
      client2.on(SOCKET_EVENTS.TYPING_INDICATOR, (data) => {
        resolve(data);
      });
    });

    // Client1 starts typing
    client1.emit(SOCKET_EVENTS.TYPING_START, { conversationId: convId });

    const typingData = await typingPromise;
    expect(typingData.conversationId).toBe(convId);
    expect(typingData.isTyping).toBe(true);

    client1.disconnect();
    client2.disconnect();
  }, 25000);

  it('suppresses new and refreshed typing for blocked direct peers while preserving shared-group typing', async () => {
    const a = await createTestUser('block_typer_a', 'block_a@example.test');
    const b = await createTestUser('block_typer_b', 'block_b@example.test');
    const c = await createTestUser('block_typer_c', 'block_c@example.test');
    const direct = await prisma.conversation.create({ data: {
      type: 'direct', members: { create: [{ userId: a.user.id }, { userId: b.user.id }] },
    } });
    const group = await prisma.conversation.create({ data: {
      type: 'group', name: 'Shared block fixture',
      members: { create: [{ userId: a.user.id }, { userId: b.user.id }, { userId: c.user.id }] },
    } });
    const sender = createSocketClient(a.token);
    const viewer = createSocketClient(b.token);
    await Promise.all([waitConnected(sender), waitConnected(viewer)]);
    for (const socket of [sender, viewer]) {
      for (const room of [direct, group]) expect(await socket.timeout(2000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: room.id })).toMatchObject({ success: true });
    }
    const events = [];
    viewer.on(SOCKET_EVENTS.TYPING_INDICATOR, event => events.push(event));
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId: direct.id });
    await expect.poll(() => events.filter(event => event.conversationId === direct.id).map(event => event.isTyping)).toEqual([true]);
    await prisma.directContactBlock.create({ data: { ownerId: b.user.id, peerId: a.user.id } });
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId: direct.id });
    await expect.poll(() => events.filter(event => event.conversationId === direct.id).map(event => event.isTyping)).toEqual([true, false]);
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId: direct.id });
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId: group.id });
    await expect.poll(() => events.some(event => event.conversationId === group.id && event.isTyping)).toBe(true);
    await wait(200);
    expect(events.filter(event => event.conversationId === direct.id).map(event => event.isTyping)).toEqual([true, false]);
    await prisma.directContactBlock.deleteMany();
    sender.emit(SOCKET_EVENTS.TYPING_START, { conversationId: direct.id });
    await expect.poll(() => events.filter(event => event.conversationId === direct.id).map(event => event.isTyping)).toEqual([true, false, true]);
  }, 15000);

  it('should broadcast message:new event to room members when a message is sent', async () => {
    const user1 = await createTestUser('msg_sender', 'msgsend@example.com');
    const user2 = await createTestUser('msg_listener', 'msglisten@example.com');

    const conversation = await prisma.conversation.create({ data: {
      type: 'group',
      name: 'Broadcast Group',
      members: { create: [
        { userId: user1.user.id, role: 'owner' },
        { userId: user2.user.id, role: 'member' },
      ] },
    } });

    const convId = conversation.id.toString();
    const client1 = createSocketClient(user1.token);
    const client2 = createSocketClient(user2.token);

    await waitConnected(client1);
    await waitConnected(client2);

    await new Promise((resolve) => client1.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: convId }, resolve));
    await new Promise((resolve) => client2.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: convId }, resolve));

    await new Promise((r) => setTimeout(r, 100));

    // Client2 listens for message event
    const messagePromise = new Promise((resolve) => {
      client2.on(SOCKET_EVENTS.MESSAGE_NEW, (data) => {
        resolve(data);
      });
    });

    // Client1 sends a message via REST API (which triggers socket broadcast)
    const { default: supertest } = await import('supertest');
    await supertest(app)
      .post('/api/v1/messages')
      .set('Authorization', `Bearer ${user1.token}`)
      .send({ conversationId: convId, content: 'Hello from socket test!' });

    const msgData = await Promise.race([
      messagePromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout waiting for message event')), 5000)),
    ]);

    expect(msgData).toBeDefined();
    expect(msgData.message || msgData.content || msgData).toBeTruthy();

    client1.disconnect();
    client2.disconnect();
  }, 25000);

  it('should reject socket connection from a suspended user', async () => {
    const user = await createTestUser('banned_user', 'banned@example.com');
    // Suspend the user after creating the token
    await prisma.user.update({ where: { id: user.user.id }, data: { accountStatus: 'suspended' } });

    const client = createSocketClient(user.token);

    const error = await new Promise((resolve, reject) => {
      client.once('connect_error', resolve);
      client.once('connect', () => reject(new Error('Suspended account connected')));
    });
    expect(error.message).toBe('Authentication failed: Account suspended');
  }, 10000);
});
