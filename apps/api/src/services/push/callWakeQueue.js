import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { hasDirectBlock } from '../directContactBlocks.js';
import { openRegistration, openWebSubscription } from './sealedRegistration.js';
const staleAge = 30 * 24 * 60 * 60_000;
const channels = {
  android: { device: 'pushDevice', wake: 'pushCallWake', table: Prisma.sql`"PushCallWake"`, registrationHash: 'identifierHash',
    enabled: () => env.PUSH_DEVICE_REGISTRATION_ENABLED && env.PUSH_WAKE_QUEUE_ENABLED,
    decode: (d, key) => openRegistration(d.sealedIdentifier, d.userId, d.familyId, key) },
  browser: { device: 'webPushSubscription', wake: 'webPushCallWake', table: Prisma.sql`"WebPushCallWake"`, registrationHash: 'endpointHash',
    enabled: () => env.WEB_PUSH_REGISTRATION_ENABLED && env.WEB_PUSH_WAKE_QUEUE_ENABLED,
    decode: (d, key) => openWebSubscription(d.sealedSubscription, d.userId, d.familyId, key) },
};
const enabled = channel => env.DIRECT_CALLS_ENABLED && env.CALL_PUSH_WAKE_ENABLED && channel.enabled();

async function sessionActive(db, userId, familyId, now) {
  return Boolean(await db.refreshToken.findFirst({ where: { userId, familyId, expiresAt: { gt: now } }, select: { id: true } }));
}

async function eligible(db, channel, callId, device, now) {
  const call = await db.directCall.findFirst({
    where: { id: callId, state: 'ringing', ringExpiresAt: { gt: now }, calleeId: device.userId },
    include: { caller: { select: { accountStatus: true } }, callee: { select: { accountStatus: true, notificationSettings: true } },
      conversation: { select: { type: true, members: { select: { userId: true, mute: { select: { memberId: true } } }, take: 3 } } } },
  });
  if (!call || call.caller.accountStatus !== 'active' || call.callee.accountStatus !== 'active'
      || call.callee.notificationSettings?.incomingCallPush !== true
      || (channel === channels.browser && ((![undefined, true].includes(call.callee.notificationSettings.desktopNotifications)) || device.expiresAt && device.expiresAt <= now))
      || device.updatedAt <= new Date(+now - staleAge) || call.conversation.type !== 'direct'
      || call.conversation.members.length !== 2 || !call.conversation.members.some(m => m.userId === call.callerId)
      || !call.conversation.members.some(m => m.userId === call.calleeId && !m.mute)
      || await hasDirectBlock(db, call.callerId, call.calleeId)
      || !await sessionActive(db, device.userId, device.familyId, now)
      || !await sessionActive(db, call.callerId, call.callerDeviceId, now)) return null;
  return call;
}

// A call wake is independent of a message wake; terminal rows retain dedupe
// until their ring deadline. No caller, call or conversation ID enters payloads.
export async function queueCallWake(db, call, now = new Date()) {
  for (const channel of Object.values(channels)) {
    if (!enabled(channel)) continue;
    const devices = await db[channel.device].findMany({
      where: { userId: call.calleeId, updatedAt: { gt: new Date(+now - staleAge) } },
      orderBy: { updatedAt: 'desc' }, take: 10,
    });
    for (const device of devices) {
      const live = await eligible(db, channel, call.id, device, now);
      if (live) await db[channel.wake].createMany({
        data: [{ deviceId: device.id, callId: call.id, retryAt: now, expiresAt: live.ringExpiresAt }],
        skipDuplicates: true,
      });
    }
  }
}

export async function drainCallWakes(kind, db, { transport, key, now = () => new Date() }) {
  const channel = channels[kind];
  const start = now();
  const expired = await db[channel.wake].findMany({ where: { expiresAt: { lte: start } }, take: 100,
    select: { deviceId: true, callId: true } });
  if (expired.length) await db[channel.wake].deleteMany({ where: { OR: expired } });
  if (!enabled(channel)) return {};
  const batch = await db.$transaction(async tx => {
    const rows = await tx.$queryRaw`SELECT "deviceId", "callId", attempts FROM ${channel.table}
      WHERE NOT finished AND "expiresAt" > ${start} AND "retryAt" <= ${start}
      AND ("leasedUntil" IS NULL OR "leasedUntil" <= ${start})
      ORDER BY "retryAt", "deviceId" LIMIT 10 FOR UPDATE SKIP LOCKED`;
    const leaseToken = randomUUID();
    if (rows.length) await tx[channel.wake].updateMany({
      where: { OR: rows.map(({deviceId, callId}) => ({deviceId, callId})) },
      data: { leaseToken, leasedUntil: new Date(+start + 60_000) },
    });
    return rows.map(row => ({ ...row, leaseToken }));
  });
  const summary = {};
  for (const row of batch) {
    const match = { deviceId: row.deviceId, callId: row.callId, leaseToken: row.leaseToken };
    const current = await db[channel.wake].findFirst({ where: match, include: { device: true } });
    if (!current) continue;
    const time = now();
    const call = enabled(channel) && await eligible(db, channel, row.callId, current.device, time);
    let status = 'skipped';
    if (call) {
      let decoded;
      try { decoded = channel.decode(current.device, key); } catch { status = 'invalid_registration'; }
      if (decoded) {
        const ttl = Math.floor((+call.ringExpiresAt - +now()) / 1000);
        if (ttl >= 1) {
          try { status = (await transport.sendCallWake(decoded, ttl)).status; } catch { status = 'retryable'; }
        }
      }
    }
    if (status === 'unregistered') {
      const d = current.device;
      await db[channel.device].deleteMany({ where: { id: d.id, familyId: d.familyId,
        [channel.registrationHash]: d[channel.registrationHash], updatedAt: d.updatedAt } });
    }
    const retryAt = new Date(+now() + 2_000 * 2 ** row.attempts);
    const retry = status === 'retryable' && row.attempts < 2 && retryAt < current.expiresAt;
    await db[channel.wake].updateMany({ where: match,
      data: { finished: !retry, retryAt, attempts: { increment: 1 }, leaseToken: null, leasedUntil: null } });
    summary[status] = (summary[status] ?? 0) + 1;
  }
  return summary;
}

// Called only by the authenticated app, never from a provider payload. Fail
// closed after logout, preference changes, conversation mute or either block.
export async function checkIncomingWake(db, { userId, familyId, platform }, now = new Date()) {
  const channel = channels[platform];
  if (!channel || !enabled(channel) || !familyId) return { available: false };
  const device = await db[channel.device].findFirst({ where: { userId, familyId } });
  if (!device) return { available: false };
  const upcoming = await db.directCall.findFirst({
    where: { calleeId: userId, state: 'ringing', ringExpiresAt: { gt: now } },
    orderBy: { createdAt: 'desc' }, select: { id: true },
  });
  const call = upcoming && await eligible(db, channel, upcoming.id, device, now);
  return call ? { available: true, callId: call.id, expiresAt: +call.ringExpiresAt } : { available: false };
}
