import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import { env } from '../config/env.js';
import { generateAccessToken } from '../utils/token.js';
import { cleanCollections, createConversation, createTestUser, prisma, signupUser } from './testSetup.js';

const prefix = '/api/v1/calls';
const original = env.DIRECT_CALLS_ENABLED;
beforeEach(async () => {
  await cleanCollections();
  env.DIRECT_CALLS_ENABLED = true;
});
afterAll(async () => {
  env.DIRECT_CALLS_ENABLED = original;
  await prisma.$disconnect();
});

async function bind(actor) {
  const familyId = randomUUID();
  await prisma.refreshToken.create({
    data: { userId: actor.user.id, familyId, hash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) },
  });
  return { ...actor, token: generateAccessToken(actor.user, familyId), familyId };
}

async function pair() {
  const [caller, callee] = await Promise.all([createTestUser().then(bind), createTestUser().then(bind)]);
  const room = await createConversation([{ userId: caller.user.id }, { userId: callee.user.id }], 'direct');
  return { caller, callee, room };
}
const as = (actor, method, path = '') => request(app)[method](prefix + path).set('Authorization', `Bearer ${actor.token}`);
const start = (actor, room, kind = 'audio') => as(actor, 'post').send({ conversationId: room.id, kind });
const act = (actor, id, action) => as(actor, 'post', `/${id}/actions`).send({ action });

it('hides disabled calls, requires a bound login, and rejects group and nonmember calls', async () => {
  const { caller, callee, room } = await pair();
  const unbound = await createTestUser();
  env.DIRECT_CALLS_ENABLED = false;
  await start(caller, room).expect(404);
  env.DIRECT_CALLS_ENABLED = true;
  await start(unbound, room).expect(401);
  const outsider = await bind(unbound);
  await start(outsider, room).expect(404);
  const group = await createConversation([{ userId: caller.user.id }, { userId: callee.user.id }]);
  await start(caller, group).expect(404);
  await start(caller, room, 'screen').expect(400);
  expect(await prisma.directCall.count()).toBe(0);
});

it('binds one selected login atomically and restricts the call metadata and hangup', async () => {
  const { caller, callee, room } = await pair();
  const sibling = await bind(callee);
  const outsider = await createTestUser().then(bind);
  const created = await start(caller, room, 'video').expect(201).expect('Cache-Control', 'private, no-store');
  const { call } = created.body.data;
  expect(call).toMatchObject({ kind: 'video', state: 'ringing', selectedSession: false });
  await as(outsider, 'get', `/${call.id}`).expect(404);
  await act(outsider, call.id, 'accept').expect(404);
  await act(caller, call.id, 'accept').expect(403);
  const contenders = await Promise.all([act(callee, call.id, 'accept'), act(sibling, call.id, 'accept')]);
  expect(contenders.map((res) => res.status).sort()).toEqual([200, 403]);
  const [winner, loser] = contenders[0].status === 200 ? [callee, sibling] : [sibling, callee];
  const info = await as(winner, 'get', `/${call.id}`).expect(200);
  expect(info.body.data.call).toMatchObject({ state: 'active', selectedSession: true });
  expect(JSON.stringify(info.body)).not.toContain(winner.familyId);
  expect(JSON.stringify(info.body)).not.toContain(caller.familyId);
  await act(loser, call.id, 'hangup').expect(403);
  const ended = await act(winner, call.id, 'hangup').expect(200);
  expect(ended.body.data.call).toMatchObject({ state: 'ended', reason: 'hangup', selectedSession: false });
});

it('permits just one simultaneous call across incoming and outgoing conversations', async () => {
  const { caller, callee, room } = await pair();
  const other = await createTestUser().then(bind);
  const thirdRoom = await createConversation([{ userId: callee.user.id }, { userId: other.user.id }], 'direct');
  const responses = await Promise.all([start(caller, room), start(callee, room), start(other, thirdRoom)]);
  expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  expect(await prisma.directCall.count({ where: { state: 'ringing' } })).toBe(1);
});

it('expires the ring and refuses a late acceptance', async () => {
  const { caller, callee, room } = await pair();
  const { call } = (await start(caller, room).expect(201)).body.data;
  await prisma.directCall.update({ where: { id: call.id }, data: { ringExpiresAt: new Date(Date.now() - 1000) } });
  const preview = await as(callee, 'get', `/${call.id}`).expect(200);
  expect(preview.body.data.call).toMatchObject({ state: 'ended', reason: 'timeout' });
  await act(callee, call.id, 'accept').expect(409);
  expect(await prisma.directCall.findUnique({ where: { id: call.id } })).toMatchObject({ state: 'ended', reason: 'timeout' });
});

it('guards repeat dialing after dismissal and rejects suspended recipients', async () => {
  const { caller, callee, room } = await pair();
  await prisma.user.update({ where: { id: callee.user.id }, data: { accountStatus: 'suspended' } });
  await start(caller, room).expect(404);
  await prisma.user.update({ where: { id: callee.user.id }, data: { accountStatus: 'active' } });
  const { call } = (await start(caller, room).expect(201)).body.data;
  await act(callee, call.id, 'decline').expect(200);
  await start(caller, room).expect(429);
});

it('accepts a real signed-in session and refuses its revoked access on subsequent requests', async () => {
  const caller = await signupUser('call_owner', 'call_owner@example.test');
  expect(caller.response.status).toBe(201);
  const callee = await createTestUser().then(bind);
  const room = await createConversation([{ userId: caller.user.id }, { userId: callee.user.id }], 'direct');
  const { call } = (await start(caller, room).expect(201)).body.data;
  await prisma.refreshToken.deleteMany({ where: { userId: caller.user.id } });
  await as(caller, 'get', `/${call.id}`).expect(401);
  await as(callee, 'get', `/${call.id}`).expect(200);
});

it('serves temporary ICE credentials only to the active call’s two selected live sessions', async () => {
  const { caller, callee, room } = await pair();
  const alternate = await bind(callee);
  const other = await createTestUser().then(bind);
  const originalUrls = env.CALL_TURN_URLS;
  const originalSecret = env.CALL_TURN_SECRET;
  env.CALL_TURN_URLS = 'turns:fixture-relay.example.test:5349';
  env.CALL_TURN_SECRET = 'Synthetic-Turn-Secret-For-This-Local-Test';
  try {
    const { call } = (await start(caller, room).expect(201)).body.data;
    const ice = (actor) => as(actor, 'get', `/${call.id}/ice`);
    await ice(caller).expect(404);
    await act(callee, call.id, 'accept').expect(200);
    const result = await ice(caller).expect(200).expect('Cache-Control', 'private, no-store');
    const peer = await ice(callee).expect(200);
    expect(result.body.data.ice.iceTransportPolicy).toBe('relay');
    expect(result.body.data.ice.iceServers[0].urls).toEqual([env.CALL_TURN_URLS]);
    expect(peer.body.data.ice.iceServers[0].username).not.toBe(result.body.data.ice.iceServers[0].username);
    expect(JSON.stringify(result.body)).not.toContain(env.CALL_TURN_SECRET);
    await ice(alternate).expect(404);
    await ice(other).expect(404);
    await act(callee, call.id, 'hangup').expect(200);
    await ice(caller).expect(404);
  } finally {
    env.CALL_TURN_URLS = originalUrls;
    env.CALL_TURN_SECRET = originalSecret;
  }
});

it('bounds relay configuration reads per account without throttling the other participant', async () => {
  const { caller, callee, room } = await pair();
  const { call } = (await start(caller, room).expect(201)).body.data;
  await act(callee, call.id, 'accept').expect(200);
  const testing = env.isTest;
  env.isTest = false;
  try {
    for (let count = 0; count < 8; count += 1) await as(caller, 'get', `/${call.id}/ice`).expect(200);
    await as(caller, 'get', `/${call.id}/ice`).expect(429);
    await as(callee, 'get', `/${call.id}/ice`).expect(200);
  } finally { env.isTest = testing; }
});

it('reports a misconfigured relay as a safe unavailable result', async () => {
  const { caller, callee, room } = await pair();
  const { call } = (await start(caller, room).expect(201)).body.data;
  await act(callee, call.id, 'accept').expect(200);
  const saved = [env.CALL_TURN_URLS, env.CALL_TURN_SECRET];
  env.CALL_TURN_URLS = 'turns:fixture-relay.example.test';
  env.CALL_TURN_SECRET = '';
  try {
    const response = await as(caller, 'get', `/${call.id}/ice`).expect(503);
    expect(response.body.error.code).toBe('CALL_RELAY_UNAVAILABLE');
  } finally { [env.CALL_TURN_URLS, env.CALL_TURN_SECRET] = saved; }
});

it('returns private completed and missed call history with stable scoped pagination', async () => {
  const { caller, callee, room } = await pair();
  const sibling = await bind(callee);
  const outsider = await createTestUser().then(bind);
  const unrelated = await createTestUser().then(bind);
  const otherRoom = await createConversation([{ userId: outsider.user.id }, { userId: unrelated.user.id }], 'direct');
  const time = Date.now() - 120_000;
  const make = (id, extras = {}) => ({
    id, conversationId: room.id, callerId: caller.user.id, calleeId: callee.user.id,
    callerDeviceId: caller.familyId, calleeDeviceId: callee.familyId, kind: 'audio', state: 'ended',
    createdAt: new Date(time), ringExpiresAt: new Date(time + 30_000),
    acceptedAt: new Date(time + 1_000), endedAt: new Date(time + 5_000), reason: 'hangup',
    ...extras,
  });
  await prisma.directCall.createMany({ data: [
    make('history_a'),
    make('history_b', { kind: 'video' }),
    make('history_missed', { state: 'ringing', acceptedAt: null, endedAt: null, reason: null, calleeDeviceId: null }),
    make('history_live', { state: 'ringing', createdAt: new Date(), ringExpiresAt: new Date(Date.now() + 30_000),
      acceptedAt: null, endedAt: null, reason: null, calleeDeviceId: null }),
    make('history_other', { conversationId: otherRoom.id, callerId: outsider.user.id, calleeId: unrelated.user.id,
      callerDeviceId: outsider.familyId, calleeDeviceId: unrelated.familyId }),
  ] });
  const first = await as(callee, 'get', '/history?limit=2').expect(200).expect('Cache-Control', 'private, no-store');
  expect(first.body.data.calls.map(call => call.id)).toEqual(['history_missed', 'history_b']);
  expect(first.body.data.calls[0]).toMatchObject({ missed: true, direction: 'incoming', acceptedAt: null,
    endedAt: time + 30_000, reason: 'timeout', peer: { id: caller.user.id } });
  expect(JSON.stringify(first.body)).not.toContain(caller.familyId);
  expect(JSON.stringify(first.body)).not.toContain(callee.familyId);
  expect(JSON.stringify(first.body)).not.toContain('history_live');
  expect(first.body.data.next).toBe('history_b');
  const second = await as(sibling, 'get', '/history?limit=2&before=history_b').expect(200);
  expect(second.body.data.calls.map(call => call.id)).toEqual(['history_a']);
  expect(second.body.data.next).toBeNull();
  expect((await as(caller, 'get', '/history').expect(200)).body.data.calls[0]).toMatchObject({ direction: 'outgoing', missed: false });
  expect((await as(outsider, 'get', '/history').expect(200)).body.data.calls.map(call => call.id)).toEqual(['history_other']);
  await as(outsider, 'get', '/history?before=history_b').expect(404);
  await as(caller, 'get', '/history?before=history_live').expect(404);
  await as(caller, 'get', '/history?limit=51').expect(400);
  await as(caller, 'get', '/history?limit=2&limit=3').expect(400);
  expect(await prisma.directCall.findUnique({ where: { id: 'history_missed' } })).toMatchObject({ state: 'ringing', endedAt: null });
  await prisma.refreshToken.deleteMany({ where: { familyId: callee.familyId } });
  await as(callee, 'get', '/history').expect(401);
});
