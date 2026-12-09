import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { setupTestDB, teardownTestDB, cleanCollections, createTestUser, createConversation } from './testSetup.js';

const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64',
);
let sender, reader, outsider, conversation;

beforeAll(setupTestDB, 60000);
afterAll(teardownTestDB);
beforeEach(async () => {
  await cleanCollections();
  sender = await createTestUser({ username: 'media_sender' });
  reader = await createTestUser({ username: 'media_reader' });
  outsider = await createTestUser({ username: 'media_outsider' });
  conversation = await createConversation([{ userId: sender.user.id }, { userId: reader.user.id }]);
});

const upload = () => request(app).post('/api/v1/media/upload').query({ conversationId: conversation.id })
  .set('Authorization', `Bearer ${sender.token}`);

describe('Conversation file sharing', () => {
  it('requires a signed-in conversation member before receiving a file', async () => {
    expect((await request(app).post('/api/v1/media/upload')).status).toBe(401);
    const res = await request(app).post('/api/v1/media/upload').query({ conversationId: conversation.id })
      .set('Authorization', `Bearer ${outsider.token}`);
    expect(res.status).toBe(404);
  });

  it('returns a useful application response when the file is missing', async () => {
    const res = await upload();
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('round-trips a shared file from upload ticket to member-only access', async () => {
    const uploaded = await upload().attach('file', image, 'garden.png');
    expect(uploaded.status).toBe(201);
    const attachment = uploaded.body.data.attachment;
    expect(attachment).toMatchObject({ type: 'image', filename: 'garden.png', size: image.length });
    expect(attachment.ticket).toEqual(expect.any(String));
    expect(attachment.url).toBeUndefined();

    const delivered = await request(app).post('/api/v1/messages').set('Authorization', `Bearer ${sender.token}`)
      .send({ conversationId: conversation.id, replyTo: null, attachments: [{ ticket: attachment.ticket }] });
    expect(delivered.status).toBe(201);
    const [{ id, url }] = delivered.body.data.message.attachments;
    expect(url).toMatch(/^private:v1:/);
    const access = await request(app).get(`/api/v1/media/${id}/access`).set('Authorization', `Bearer ${reader.token}`);
    expect(access.status).toBe(200);
    expect(access.headers['cache-control']).toBe('private, no-store');
    expect(access.body.data.expiresAt).toBeGreaterThan(Date.now()/1000);
    const inaccessible = await request(app).get(`/api/v1/media/${id}/access`).set('Authorization', `Bearer ${outsider.token}`);
    expect(inaccessible.status).toBe(404);
  });

  it('declines unsupported plain-text attachments', async () => {
    const res = await upload().attach('file', Buffer.from('shopping list'), 'list.txt');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/supported/);
  });
});
