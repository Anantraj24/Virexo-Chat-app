import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import app from '../app.js';
import { cleanCollections, prisma, createTestUser } from './testSetup.js';

const account = {
  username: 'session_owner',
  email: 'session-owner@example.test',
  password: 'LocalSession123',
};

beforeEach(() => cleanCollections());
afterAll(() => prisma.$disconnect());

function authorized(req, accessToken, cookie) {
  req.set('Authorization', `Bearer ${accessToken}`);
  if (cookie) req.set('Cookie', cookie);
  return req;
}

describe('Account-scoped refresh sessions', () => {
  it('lists safe metadata and revokes only the selected separate login', async () => {
    const first = await request(app).post('/api/v1/auth/signup').send(account).expect(201);
    const second = await request(app).post('/api/v1/auth/login')
      .send({ identifier: account.email, password: account.password }).expect(200);
    await prisma.refreshToken.create({ data: {
      userId: first.body.data.user.id,
      familyId: '00000000-0000-4000-8000-000000000005',
      hash: 'expired-test-fixture',
      expiresAt: new Date(Date.now() - 1000),
    } });
    const firstToken = first.body.data.accessToken;
    const firstCookie = first.headers['set-cookie'];
    const list = await authorized(request(app).get('/api/v1/auth/sessions'), firstToken, firstCookie).expect(200);

    expect(list.headers['cache-control']).toBe('private, no-store');
    const sessions = list.body.data.sessions;
    expect(sessions).toHaveLength(2);
    for (const session of sessions) {
      expect(Object.keys(session).sort()).toEqual(['current', 'expiresAt', 'id', 'rotatedAt']);
    }
    const current = sessions.find((session) => session.current);
    const other = sessions.find((session) => !session.current);
    expect(current).toBeDefined();
    expect(other).toBeDefined();

    const removed = await authorized(request(app).delete(`/api/v1/auth/sessions/${other.id}`), firstToken).expect(200);
    expect(removed.body.data).toEqual({ id: other.id, revoked: true, current: false });
    const ended = await authorized(request(app).get('/api/v1/auth/me'), second.body.data.accessToken).expect(401);
    expect(ended.body.error.code).toBe('SESSION_REVOKED');
    await authorized(request(app).get('/api/v1/auth/me'), firstToken).expect(200);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', second.headers['set-cookie']).expect(401);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', firstCookie).expect(200);

    const remaining = await authorized(request(app).get('/api/v1/auth/sessions'), firstToken).expect(200);
    expect(remaining.body.data.sessions.map(({ id, current }) => ({ id, current }))).toEqual([{ id: current.id, current: true }]);
  });

  it('marks the bearer device as current without trusting a different same-account cookie', async () => {
    const first = await request(app).post('/api/v1/auth/signup').send(account).expect(201);
    const second = await request(app).post('/api/v1/auth/login')
      .send({ identifier: account.email, password: account.password }).expect(200);
    const firstToken = first.body.data.accessToken;
    const secondToken = second.body.data.accessToken;
    const own = await authorized(request(app).get('/api/v1/auth/sessions'), firstToken).expect(200);
    const id = own.body.data.sessions.find(session => session.current).id;
    const mismatched = await authorized(request(app).get('/api/v1/auth/sessions'), firstToken, second.headers['set-cookie']).expect(200);
    expect(mismatched.body.data.sessions.find(session => session.current).id).toBe(id);
    const secondList = await authorized(request(app).get('/api/v1/auth/sessions'), secondToken).expect(200);
    expect(secondList.body.data.sessions.find(session => session.current).id).not.toBe(id);
    const revoked = await authorized(request(app).delete(`/api/v1/auth/sessions/${id}`), firstToken, second.headers['set-cookie']).expect(200);
    expect(revoked.body.data).toEqual({ id, revoked: true, current: true });
    expect(revoked.headers['set-cookie']).toBeUndefined();
    await authorized(request(app).get('/api/v1/auth/me'), firstToken).expect(401);
    await authorized(request(app).get('/api/v1/auth/me'), secondToken).expect(200);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', second.headers['set-cookie']).expect(200);
  });

  it('cannot list or revoke another account’s session using a different bearer token', async () => {
    const first = await request(app).post('/api/v1/auth/signup').send(account).expect(201);
    const ownerToken = first.body.data.accessToken;
    const ownerCookie = first.headers['set-cookie'];
    const ownerList = await authorized(request(app).get('/api/v1/auth/sessions'), ownerToken, ownerCookie).expect(200);
    const id = ownerList.body.data.sessions[0].id;

    const outsider = await createTestUser();
    const outsiderList = await authorized(request(app).get('/api/v1/auth/sessions'), outsider.token, ownerCookie).expect(200);
    expect(outsiderList.body.data.sessions).toEqual([]);
    await authorized(request(app).delete(`/api/v1/auth/sessions/${id}`), outsider.token).expect(404);
    await request(app).post('/api/v1/auth/refresh').set('Cookie', ownerCookie).expect(200);
  });

  it('requires authentication and rejects an invalid session ID', async () => {
    await request(app).get('/api/v1/auth/sessions').expect(401);
    const user = await createTestUser();
    const result = await authorized(request(app).delete('/api/v1/auth/sessions/not-an-id'), user.token).expect(400);
    expect(result.body.error.code).toBe('INVALID_SESSION_ID');
  });
});
