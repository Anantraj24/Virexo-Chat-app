import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../app.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';
import { markRead, syncReceiptsForUser } from '../services/receiptService.js';

beforeEach(cleanCollections);
afterAll(() => prisma.$disconnect());

describe('Receipt sharing preferences', () => {
  it('keeps private receipts out of another member’s snapshots while preserving the owner’s state', async () => {
    const [sender, reader] = await Promise.all([createTestUser(), createTestUser()]);
    const auth = (method, path, { token }) => request(app)[method](path).set('Authorization', `Bearer ${token}`);
    const chat = await createConversation([{ userId: sender.user.id }, { userId: reader.user.id }]);
    const conversationPath = `/api/v1/conversations/${chat.id}`;
    const historyPath = `/api/v1/messages/conversation/${chat.id}`;
    const message = await prisma.message.create({ data: {
      conversationId: chat.id, senderId: sender.user.id, content: 'Synthetic message', createdAt: new Date('2026-01-01T00:00:00Z'),
    } });
    const shared = await auth('get', historyPath, sender).expect(200);
    expect(shared.body.data.messages[0].status).toBe('read');
    await auth('patch', '/api/v1/users/privacy', reader).send({ readReceipts: 'nobody' }).expect(200);
    const result = await markRead(chat.id, reader.user.id);
    expect(result.unreadCount).toBe(0);
    const readerCursor = (members) => members.find(({ userId }) => userId === reader.user.id);
    const privateCursor = { lastReadAt: null, lastDeliveredAt: null };
    const history = (await auth('get', historyPath, sender).expect(200)).body.data;
    expect(history.messages[0]).toMatchObject({ status: 'sent' });
    expect(history.messages[0]).not.toHaveProperty('readBy');
    expect(readerCursor(history.memberCursors)).toMatchObject(privateCursor);
    const around = (await auth('get', `${historyPath}/around/${message.id}`, sender).expect(200)).body.data;
    expect(around.messages[0].status).toBe('sent');
    const details = (await auth('get', conversationPath, sender).expect(200)).body.data.conversation;
    expect(readerCursor(details.members)).toMatchObject(privateCursor);
    expect(readerCursor(details.members).user).not.toHaveProperty('privacySettings');
    const list = (await auth('get', '/api/v1/conversations', sender).expect(200)).body.data.conversations;
    expect(readerCursor(list.find(({ id }) => id === chat.id).members)).toMatchObject(privateCursor);
    const otherSync = await syncReceiptsForUser(sender.user.id);
    expect(readerCursor(otherSync[chat.id].members)).toMatchObject(privateCursor);
    const ownSync = await syncReceiptsForUser(reader.user.id);
    expect(ownSync[chat.id].lastReadAt).toEqual(result.lastReadAt);
    expect(readerCursor(ownSync[chat.id].members).lastReadAt).toEqual(result.lastReadAt);
    await auth('patch', '/api/v1/users/privacy', reader).send({ readReceipts: 'everyone' }).expect(200);
    const restored = (await auth('get', historyPath, sender).expect(200)).body.data;
    expect(restored.messages[0].status).toBe('read');
  });
});
