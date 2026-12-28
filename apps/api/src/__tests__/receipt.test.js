import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupTestDB, teardownTestDB, cleanCollections, prisma } from './testSetup.js';
import { markDelivered, markRead, syncReceiptsForUser } from '../services/receiptService.js';



beforeAll(async () => {
  await setupTestDB();
    await cleanCollections();
}, 60000);

afterAll(async () => {
  await teardownTestDB();
});

beforeEach(async () => {
  await cleanCollections();
});

describe('Delivery & Read State Integration Tests (Phase 11)', () => {
  async function createTestUser(username, email, readReceipts = 'everyone') {
    const uniqueName = `${username}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const uniqueEmail = `${Date.now()}_${Math.random().toString(36).slice(2, 5)}_${email}`;
    return prisma.user.create({ data: {
      username: uniqueName,
      email: uniqueEmail,
      passwordHash: 'hashed_pass',
      privacySettings: { readReceipts },
    } });
  }

  it('should update member lastDeliveredAt idempotently', async () => {
    const user1 = await createTestUser('user_one', 'u1@example.com');
    const user2 = await createTestUser('user_two', 'u2@example.com');

    const conversation = await prisma.conversation.create({ data: {
      type: 'direct',
      members: { create: [
        { userId: user1.id, role: 'member' },
        { userId: user2.id, role: 'member' },
      ] },
    } });

    const conversationId = conversation.id.toString();

    // Mark delivered
    const del1 = await markDelivered(conversationId, user2.id.toString());
    expect(del1).toBeTruthy();

    const updatedConv = await prisma.conversation.findUnique({ where: { id: conversationId }, include: { members: true } });
    const member2 = updatedConv.members.find((m) => m.userId.toString() === user2.id.toString());
    expect(member2.lastDeliveredAt).toBeDefined();
  });

  it('uses only an existing message from the same conversation for a delivery receipt', async () => {
    const sender = await createTestUser('receipt_sender', 'receipt_sender@example.test');
    const recipient = await createTestUser('receipt_recipient', 'receipt_recipient@example.test');
    const chat = await prisma.conversation.create({ data: {
      type: 'group',
      members: { create: [{ userId: sender.id }, { userId: recipient.id }] },
    } });
    const secondChat = await prisma.conversation.create({ data: {
      type: 'group',
      members: { create: [{ userId: sender.id }] },
    } });
    const memberKey = { userId_conversationId: { userId: recipient.id, conversationId: chat.id } };
    const before = await prisma.conversationMember.findUnique({ where: memberKey });
    const secondMessage = await prisma.message.create({ data: {
      conversationId: secondChat.id, senderId: sender.id, content: 'Second conversation',
    } });
    expect(await markDelivered(chat.id, recipient.id, secondMessage.id)).toBeNull();
    expect(await markDelivered(chat.id, recipient.id, 'not_a_stored_message')).toBeNull();
    expect((await prisma.conversationMember.findUnique({ where: memberKey })).lastDeliveredAt)
      .toEqual(before.lastDeliveredAt);

    const actual = await prisma.message.create({ data: {
      conversationId: chat.id, senderId: sender.id, content: 'First conversation',
    } });
    expect(await markDelivered(chat.id, recipient.id, actual.id)).toEqual(actual.createdAt);
  });

  it('should update lastReadAt and calculate zero unreadCount when user marks conversation read', async () => {
    const user1 = await createTestUser('sender_user', 'sender_p@example.com', 'everyone');
    const user2 = await createTestUser('private_user', 'private@example.com', 'nobody');

    const conversation = await prisma.conversation.create({ data: {
      type: 'direct',
      members: { create: [
        { userId: user1.id, role: 'member' },
        { userId: user2.id, role: 'member' },
      ] },
    } });

    const convId = conversation.id.toString();

    // Create an unread message from user1
    await prisma.message.create({ data: {
      conversationId: convId,
      senderId: user1.id,
      content: 'Unread test message',
    } });

    // User2 (privacy = nobody) marks conversation read
    const result = await markRead(convId, user2.id.toString());

    expect(result).toBeDefined();
    expect(result.unreadCount).toBe(0);
    expect(result.lastReadAt).toBeInstanceOf(Date);

    // Verify DB state
    const updatedConv = await prisma.conversation.findUnique({ where: { id: convId }, include: { members: true } });
    const member2 = updatedConv.members.find((m) => m.userId.toString() === user2.id.toString());
    expect(member2.lastReadAt.getTime()).toBeCloseTo(result.lastReadAt.getTime(), -2);
  });

  it('keeps the newer delivery when devices report messages out of order during a read', async () => {
    const sender = await createTestUser('concurrent_sender', 'send@example.test');
    const reader = await createTestUser('concurrent_reader', 'read@example.test');
    const conversation = await prisma.conversation.create({ data: {
      type: 'direct', members: { create: [{ userId: sender.id }, { userId: reader.id }] },
    } });
    const createMessage = (createdAt) => prisma.message.create({ data: {
      conversationId: conversation.id, senderId: sender.id, content: 'Synthetic message', createdAt,
    } });
    const older = await createMessage(new Date('2026-01-01T00:00:00Z'));
    const newer = await createMessage(new Date(Date.now() + 60000));
    expect(await markDelivered(conversation.id, reader.id, newer.id)).toEqual(newer.createdAt);
    const [stale, read] = await Promise.all([
      markDelivered(conversation.id, reader.id, older.id),
      markRead(conversation.id, reader.id),
    ]);
    const member = await prisma.conversationMember.findUnique({ where: {
      userId_conversationId: { userId: reader.id, conversationId: conversation.id },
    } });
    expect(stale).toEqual(newer.createdAt);
    expect(member.lastDeliveredAt).toEqual(newer.createdAt);
    expect(member.lastReadAt).toEqual(read.lastReadAt);
    expect(read.unreadCount).toBe(1);
  });

  it('should sync receipts for user reconnect', async () => {
    const user1 = await createTestUser('sync_user1', 'sync1@example.com');
    const user2 = await createTestUser('sync_user2', 'sync2@example.com');

    const conversation = await prisma.conversation.create({ data: {
      type: 'direct',
      members: { create: [
        { userId: user1.id, role: 'member' },
        { userId: user2.id, role: 'member' },
      ] },
    } });

    const syncData = await syncReceiptsForUser(user1.id.toString());
    expect(syncData[conversation.id.toString()]).toBeDefined();
    expect(syncData[conversation.id.toString()].unreadCount).toBe(0);
  });
});
