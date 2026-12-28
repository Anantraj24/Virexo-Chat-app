import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { io as connect } from 'socket.io-client';
import request from 'supertest';
import { SOCKET_EVENTS } from '@virexo/shared';
import app from '../app.js';
import { env } from '../config/env.js';
import { initSocketServer } from '../socket/socketServer.js';
import { generateAccessToken } from '../utils/token.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';

async function bind(account) {
  const familyId = randomUUID();
  await prisma.refreshToken.create({
    data: { userId: account.user.id, familyId, hash: randomUUID(), expiresAt: new Date(Date.now() + 120_000) },
  });
  return { ...account, familyId, token: generateAccessToken(account.user, familyId) };
}

const once = (client, event) => new Promise((resolve) => client.once(event, resolve));
const signal = (client, envelope) => client.timeout(3_000).emitWithAck(SOCKET_EVENTS.CALL_SIGNAL, envelope);
const as = (actor, method, path = '') => request(app)[method](`/api/v1/calls${path}`).set('Authorization', `Bearer ${actor.token}`);

it('relays one-to-one signaling only to the selected login, including after a reconnect', async () => {
  const flags = [env.DIRECT_CALLS_ENABLED, env.SOCKET_REDIS_URL];
  env.DIRECT_CALLS_ENABLED = true;
  env.SOCKET_REDIS_URL = '';
  const server = http.createServer(app);
  const sio = initSocketServer(server);
  const clients = [];
  try {
    await cleanCollections();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const [a, b, c] = await Promise.all(Array.from({ length: 3 }, () => createTestUser().then(bind)));
    const sibling = await bind(b);
    const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }], 'direct');
    async function socket(actor) {
      const instance = connect(`http://127.0.0.1:${server.address().port}`, {
        auth: { token: actor.token }, transports: ['websocket'], reconnection: false, autoConnect: false,
      });
      clients.push(instance);
      const connected = once(instance, 'connect');
      instance.connect();
      await connected;
      return instance;
    }
    const [caller, recipient, otherLogin, outside] = await Promise.all([a, b, sibling, c].map(socket));
    const seen = [];
    outside.on(SOCKET_EVENTS.CALL_CHANGED, (event) => seen.push(event));
    outside.on(SOCKET_EVENTS.CALL_SIGNAL, (event) => seen.push(event));
    otherLogin.on(SOCKET_EVENTS.CALL_SIGNAL, (event) => seen.push(event));

    const ringing = once(recipient, SOCKET_EVENTS.CALL_CHANGED);
    const siblingRing = once(otherLogin, SOCKET_EVENTS.CALL_CHANGED);
    const { call } = (await as(a, 'post').send({ conversationId: room.id, kind: 'audio' }).expect(201)).body.data;
    expect(await ringing).toEqual({ callId: call.id });
    expect(await siblingRing).toEqual({ callId: call.id });
    const active = await as(b, 'get', '/active').expect(200);
    expect(active.body.data.call.id).toBe(call.id);
    expect((await as(c, 'get', '/active').expect(200)).body.data.call).toBeNull();
    const sdp = { callId: call.id, kind: 'offer', description: { sdp: 'v=0\r\n' } };
    expect(await signal(caller, sdp)).toMatchObject({ success: false });
    const accepted = once(caller, SOCKET_EVENTS.CALL_CHANGED);
    await as(b, 'post', `/${call.id}/actions`).send({ action: 'accept' }).expect(200);
    expect(await accepted).toEqual({ callId: call.id });

    recipient.disconnect();
    const reconnected = await socket(b);
    const nextOffer = once(reconnected, SOCKET_EVENTS.CALL_SIGNAL);
    expect(await signal(caller, sdp)).toEqual({ success: true });
    expect(await nextOffer).toEqual(sdp);
    const answer = { ...sdp, kind: 'answer' };
    expect(await signal(outside, answer)).toMatchObject({ success: false });
    expect(await signal(otherLogin, answer)).toMatchObject({ success: false });
    expect(await signal(caller, answer)).toMatchObject({ success: false });
    expect(await signal(reconnected, { ...answer, description: { sdp: 'a'.repeat(24_001) } })).toEqual({
      success: false, code: 'INVALID_CALL_SIGNAL',
    });
    const nextAnswer = once(caller, SOCKET_EVENTS.CALL_SIGNAL);
    expect(await signal(reconnected, answer)).toEqual({ success: true });
    expect(await nextAnswer).toEqual(answer);
    const ice = { callId: call.id, kind: 'ice', description: { candidate: 'candidate:fixture', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null } };
    const nextIce = once(reconnected, SOCKET_EVENTS.CALL_SIGNAL);
    expect(await signal(caller, ice)).toEqual({ success: true });
    expect(await nextIce).toEqual(ice);

    await prisma.refreshToken.deleteMany({ where: { userId: b.user.id, familyId: b.familyId } });
    expect(await signal(caller, ice)).toMatchObject({ success: false });
    await as(a, 'post', `/${call.id}/actions`).send({ action: 'hangup' }).expect(200);
    expect(await signal(caller, ice)).toMatchObject({ success: false });
    await setTimeout(100);
    expect(seen).toEqual([]);
  } finally {
    for (const client of clients) client.disconnect();
    await sio.close();
    [env.DIRECT_CALLS_ENABLED, env.SOCKET_REDIS_URL] = flags;
    await prisma.$disconnect();
  }
}, 20_000);
