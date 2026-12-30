import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import * as webPush from 'web-push';
import request from 'supertest';
import { env } from '../config/env.js';
import app from '../app.js';
import { generateAccessToken } from '../utils/token.js';
import { digestRegistration, sealRegistration, sealWebSubscription } from '../services/push/sealedRegistration.js';
import { drainCallWakes, queueCallWake } from '../services/push/callWakeQueue.js';
import { cleanCollections, createConversation, createTestUser, prisma } from './testSetup.js';
const flags = ['DIRECT_CALLS_ENABLED','CALL_PUSH_WAKE_ENABLED','PUSH_DEVICE_REGISTRATION_ENABLED','PUSH_WAKE_QUEUE_ENABLED','WEB_PUSH_REGISTRATION_ENABLED','WEB_PUSH_WAKE_QUEUE_ENABLED'];
const originals = flags.map(name => env[name]);
beforeEach(async () => { await cleanCollections(); flags.forEach(name => { env[name] = true; }); });
afterAll(async () => { flags.forEach((name, i) => { env[name] = originals[i]; }); await prisma.$disconnect(); });
async function bind(overrides = {}) {
  const { user } = await createTestUser(overrides);
  const familyId = randomUUID();
  await prisma.refreshToken.create({ data: { userId: user.id, familyId, hash: randomUUID(), expiresAt: new Date(Date.now() + 120000) } });
  return { user, familyId, token: generateAccessToken(user, familyId) };
}
const as = (a, method, route) => request(app)[method](route).set('Authorization', `Bearer ${a.token}`);
async function fixture(optedIn = true) {
  const a = await bind(), b = await bind({ notificationSettings: { incomingCallPush: optedIn } }), outsider = await bind();
  const room = await createConversation([{ userId: a.user.id }, { userId: b.user.id }], 'direct');
  const key = randomBytes(32), id = randomBytes(24).toString('base64url');
  await prisma.pushDevice.create({ data: { userId: b.user.id, familyId: b.familyId, identifierHash: digestRegistration(id),
    sealedIdentifier: sealRegistration(id, b.user.id, b.familyId, key) } });
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + id, expirationTime: null,
    keys: { p256dh: webPush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') } };
  await prisma.webPushSubscription.create({data:{userId:b.user.id,familyId:b.familyId,endpointHash:digestRegistration(subscription.endpoint),
    sealedSubscription:sealWebSubscription(subscription,b.user.id,b.familyId,key)}});
  const start = async () => (await as(a,'post','/api/v1/calls').send({conversationId:room.id,kind:'video'}).expect(201)).body.data.call;
  const check = (actor = b, platform = 'android') => as(actor,'get',`/api/v1/calls/incoming-wake?platform=${platform}`);
  return { a,b,outsider,room,key,id,subscription,start,check };
}
const worker = f => ({ key:f.key, transport:{ sendCallWake:vi.fn(async () => ({ status:'accepted' })) } });
it('queues bound registered recipients only, sends generic wake with ring TTL at most once per job, and checks endpoint scope', async () => {
  const f=await fixture(), call=await f.start();
  expect(await prisma.pushCallWake.count()).toBe(1); expect(await prisma.webPushCallWake.count()).toBe(1);
  const available={available:true, callId:call.id,expiresAt:call.ringExpiresAt};
  expect((await f.check().expect(200)).body.data).toEqual(available);
  expect((await f.check(f.b,'browser').expect(200)).body.data).toEqual(available);
  expect((await f.check(f.a).expect(200)).body.data).toEqual({available:false});
  expect((await f.check(f.outsider).expect(200)).body.data).toEqual({available:false});
  const a=worker(f), b=worker(f);
  const result=await Promise.all([drainCallWakes('android',prisma,a),drainCallWakes('android',prisma,a)]);
  expect(result.reduce((n,r)=>n+(r.accepted??0),0)).toBe(1);
  expect(a.transport.sendCallWake).toHaveBeenCalledTimes(1);
  expect(a.transport.sendCallWake.mock.calls[0][0]).toBe(f.id);
  expect(a.transport.sendCallWake.mock.calls[0][1]).toBeGreaterThan(0);
  expect(a.transport.sendCallWake.mock.calls[0][1]).toBeLessThanOrEqual(30);
  expect(await drainCallWakes('browser',prisma,b)).toEqual({accepted:1});
  await queueCallWake(prisma,call);
  expect(await drainCallWakes('android',prisma,a)).toEqual({});
  expect(await drainCallWakes('browser',prisma,b)).toEqual({});
});
it.each(['disabled','opted-out','mute','block','expire','accepted','revocation','caller-revocation','membership'])('rechecks %s before claiming a generic wake',async operation=>{
 const f=await fixture(), call=await f.start();
 const w=worker(f);
 switch(operation){
  case 'disabled': env.CALL_PUSH_WAKE_ENABLED=false;break;
  case 'opted-out': await prisma.user.update({where:{id:f.b.user.id},data:{notificationSettings:{incomingCallPush:false}}});break;
  case 'mute': await prisma.conversationMute.create({data:{memberId:f.room.members.find(m=>m.userId===f.b.user.id).id}});break;
  case 'block': await prisma.directContactBlock.create({data:{ownerId:f.a.user.id,peerId:f.b.user.id}});break;
  case 'expire': await prisma.directCall.update({where:{id:call.id},data:{ringExpiresAt:new Date(0)}});break;
  case 'accepted': await as(f.b,'post',`/api/v1/calls/${call.id}/actions`).send({action:'accept'}).expect(200);break;
  case 'revocation': await prisma.refreshToken.deleteMany({where:{userId:f.b.user.id}});break;
  case 'caller-revocation': await prisma.refreshToken.deleteMany({where:{userId:f.a.user.id}});break;
  case 'membership': await prisma.conversationMember.delete({where:{id:f.room.members.find(m=>m.userId===f.b.user.id).id}});break;
 }
 if(operation==='revocation') await f.check().expect(401);
 else expect((await f.check().expect(200)).body.data).toEqual({available:false});
 await drainCallWakes('android',prisma,w); await drainCallWakes('browser',prisma,w);
 expect(w.transport.sendCallWake).not.toHaveBeenCalled();
});
it('never queues a disabled or nonconsenting account',async()=>{
 const f=await fixture(false); const call=await f.start();
 expect(await prisma.pushCallWake.count()).toBe(0); expect(await prisma.webPushCallWake.count()).toBe(0);
 await prisma.user.update({where:{id:f.b.user.id},data:{notificationSettings:{incomingCallPush:true}}});
 env.CALL_PUSH_WAKE_ENABLED=false; await queueCallWake(prisma,call);
 expect(await prisma.pushCallWake.count()).toBe(0); expect(await prisma.webPushCallWake.count()).toBe(0);
});

it('updates explicit opt-in without overwriting other notification preferences',async()=>{
  const f=await fixture(false);
  const route='/api/v1/users/notifications';
  await as(f.b,'patch',route).send({incomingCallPush:'true'}).expect(400);
  expect((await as(f.b,'patch',route).send({incomingCallPush:true}).expect(200)).body.data.notificationSettings.incomingCallPush).toBe(true);
  expect((await as(f.b,'patch',route).send({soundEnabled:false}).expect(200)).body.data.notificationSettings.incomingCallPush).toBe(true);
});
