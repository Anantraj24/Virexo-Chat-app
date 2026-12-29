import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { setupTestDB, teardownTestDB, cleanCollections, createTestUser, createConversation, prisma } from './testSetup.js';

beforeAll(async () => {
  await setupTestDB();
}, 60000);

afterAll(async () => {
  await teardownTestDB();
});

beforeEach(async () => {
  await cleanCollections();
});

describe('Search API Security Integration Tests', () => {

  async function getAuthToken() {
    const unique = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const signupRes = await request(app).post('/api/v1/auth/signup').send({
      username: `search_${unique}`,
      email: `tester_${unique}@example.com`,
      password: 'Password123!',
    });
    return signupRes.body.data.accessToken;
  }

  it('GET /api/v1/search/users should prevent NoSQL injection by dropping invalid types', async () => {
    const token = await getAuthToken();

    // Sending an object instead of a string to cause NoSQL injection.
    // Express-validator should block this or parse it safely.
    const res = await request(app)
      .get('/api/v1/search/users?q[$ne]=x')
      .set('Authorization', `Bearer ${token}`);

    // Should return 400 Validation Error because q is not a string (it's an object)
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });

  it('GET /api/v1/search/messages should enforce valid limits', async () => {
    const token = await getAuthToken();

    const res = await request(app)
      .get('/api/v1/search/messages?q=hello&limit=5000')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });

  it('GET /api/v1/search/messages should prevent NoSQL injection on senderId', async () => {
    const token = await getAuthToken();

    // The validator enforces senderId is a MongoID, an object will fail validation
    const res = await request(app)
      .get('/api/v1/search/messages?q=hello&senderId[$ne]=null')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_INPUT');
  });
});

describe('Search cursor and privacy', () => {
  it('uses a paired cursor for equal timestamps and excludes deleted and unrelated messages', async () => {
    const [member, outsider] = await Promise.all([createTestUser(), createTestUser()]);
    const room = await createConversation([{ userId: member.user.id }]);
    const privateRoom = await createConversation([{ userId: outsider.user.id }]);
    const createdAt = new Date('2026-01-01T10:00:00.000Z');
    const records = await Promise.all([
      ...['first', 'second'].map(content => prisma.message.create({ data: {
        conversationId: room.id, senderId: member.user.id, content: `needle ${content}`, createdAt,
      } })),
      prisma.message.create({ data: { conversationId: room.id, senderId: member.user.id, content: 'needle deleted', createdAt, isDeleted: true } }),
      prisma.message.create({ data: { conversationId: privateRoom.id, senderId: outsider.user.id, content: 'needle private', createdAt } }),
      prisma.message.create({ data: { conversationId: room.id, senderId: member.user.id, content: 'needle outside date filter', createdAt: new Date('2025-12-31T00:00:00Z') } }),
    ]);
    const ids = records.slice(0, 2).map(row => row.id).sort().reverse();
    const search = (actor, extra = {}) => request(app).get('/api/v1/search/messages').set('Authorization', `Bearer ${actor.token}`)
      .query({ q: 'needle', startDate: '2026-01-01T00:00:00Z', limit: 1, ...extra });
    const first = (await search(member).expect(200)).body.data;
    expect(first.messages.map(row => row.id)).toEqual([ids[0]]);
    expect(first.nextCursor).toBe(createdAt.toISOString());
    expect(first.nextCursorId).toBe(ids[0]);
    const second = (await search(member, { cursor: first.nextCursor, cursorId: first.nextCursorId }).expect(200)).body.data;
    expect(second.messages.map(row => row.id)).toEqual([ids[1]]);
    expect(second.nextCursor).toBeNull();
    expect(second.nextCursorId).toBeNull();
    // A legacy timestamp-only client still works, with the documented tie limitation.
    expect((await search(member, { cursor: first.nextCursor }).expect(200)).body.data.messages).toEqual([]);
    expect((await search(outsider, { conversationId: room.id }).expect(200)).body.data.messages).toEqual([]);
    await search(member, { cursorId: ids[0] }).expect(400);
  });

  it('masks a private reader in conversation search while retaining the reader’s own receipt timestamps', async () => {
    const [member, reader, outsider] = await Promise.all([createTestUser(), createTestUser({
      privacySettings: { readReceipts: 'nobody' },
    }), createTestUser()]);
    const room = await createConversation([{ userId: member.user.id }, { userId: reader.user.id }], 'group', { name: 'Synthetic receipt search' });
    const search = actor => request(app).get('/api/v1/search/conversations').query({ q: 'Synthetic receipt search' })
      .set('Authorization', `Bearer ${actor.token}`).expect(200);
    const result = (await search(member)).body.data.conversations;
    expect(result.map(row => row.id)).toEqual([room.id]);
    const other = result[0].members.find(row => row.userId === reader.user.id);
    expect(other).toMatchObject({ lastReadAt: null, lastDeliveredAt: null });
    expect(other.user).not.toHaveProperty('privacySettings');
    const own = (await search(reader)).body.data.conversations[0].members.find(row => row.userId === reader.user.id);
    expect(own.lastReadAt).not.toBeNull();
    expect(own.lastDeliveredAt).not.toBeNull();
    expect(own.user).not.toHaveProperty('privacySettings');
    expect((await search(outsider)).body.data.conversations).toEqual([]);
  });
});
