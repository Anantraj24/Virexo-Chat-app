import { randomUUID } from 'node:crypto';
import { hasDirectBlock } from '../directContactBlocks.js';
import { isAccessSessionActive } from '../refreshSessionService.js';
import { Prisma } from '@prisma/client';
import { openRegistration, openWebSubscription } from './sealedRegistration.js';

const minutes = (n) => n * 60_000;
const leaseLength = minutes(2);
const maximumDelay = minutes(5);
const staleDeviceAge = minutes(30 * 24 * 60);
const maximumAttempts = 4;

const android = {
  device: 'pushDevice',
  wake: 'pushWake',
  deviceTable: Prisma.sql`"PushDevice"`,
  wakeTable: Prisma.sql`"PushWake"`,
  registrationHash: 'identifierHash',
  decode: (device, key) => openRegistration(device.sealedIdentifier, device.userId, device.familyId, key),
};
const browser = {
  device: 'webPushSubscription',
  wake: 'webPushWake',
  deviceTable: Prisma.sql`"WebPushSubscription"`,
  wakeTable: Prisma.sql`"WebPushWake"`,
  registrationHash: 'endpointHash',
  decode: (device, key) => openWebSubscription(device.sealedSubscription, device.userId, device.familyId, key),
};

// Desktop notification consent is distinct from browser subscription and login consent.
// Keep legacy omitted settings compatible, but malformed settings fail closed.
function desktopAllowed(settings) {
  try {
    const value = typeof settings === 'string' ? JSON.parse(settings) : settings;
    return value == null || (typeof value === 'object' && !Array.isArray(value)
      && (value.desktopNotifications === undefined || value.desktopNotifications === true));
  } catch { return false; }
}

// Group wakes require a separate explicit account-wide opt-in. Old settings
// and malformed values fail closed; per-room mute remains authoritative.
function groupAllowed(settings, username, message) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
  if (settings.groupPushMode === 'all') return true;
  if (settings.groupPushMode !== 'mentions' || (settings.notifyOnMention !== undefined && settings.notifyOnMention !== true) ||
      message.forwardedFromId || typeof message.content !== 'string') return false;
  return [...message.content.matchAll(/@(\w+)/g)].some((match) => match[1] === username);
}

async function enqueue(channel, kind, db, message, now = new Date()) {
  const where = {
    userId: { not: message.senderId }, updatedAt: { gt: new Date(now.getTime() - staleDeviceAge) },
    ...(channel === browser ? { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } : {}),
    user: { accountStatus: 'active', conversationMemberships: {
      some: { conversationId: message.conversationId, lastReadAt: { lt: message.createdAt },
        joinedAt: { lte: message.createdAt }, mute: { is: null }, conversation: { type: kind } },
    }, ...(kind === 'group' ? { OR: ['all', 'mentions'].map(mode => ({
      notificationSettings: { path: ['groupPushMode'], equals: mode },
    })) } : {}) },
  };
  const expiresAt = new Date(now.getTime() + maximumDelay);
  // Direct accounts have at most ten active sessions. Group fan-out is bounded
  // to 1,000 explicitly opted-in registrations per message, read in pages.
  let cursor;
  for (let processed = 0; processed < (kind === 'group' ? 1000 : 10);) {
    const size = kind === 'group' ? 50 : 10;
    const eligible = await db[channel.device].findMany({
      where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, userId: true, familyId: true, user: { select: { notificationSettings: true, username: true } } },
      orderBy: kind === 'group' ? { id: 'asc' } : { updatedAt: 'desc' }, take: size,
    });
    for (const device of eligible) {
      if (channel === browser && !desktopAllowed(device.user.notificationSettings)) continue;
      if (kind === 'group' && !groupAllowed(device.user.notificationSettings, device.user.username, message)) continue;
      if (kind === 'direct' && await hasDirectBlock(db, message.senderId, device.userId)) continue;
      if (!await isAccessSessionActive(device.userId, device.familyId)) continue;
      await db.$executeRaw`
        INSERT INTO ${channel.wakeTable} ("deviceId", "messageId", "messageAt", "retryAt", "expiresAt")
        SELECT id, ${message.id}, ${message.createdAt}, ${now}, ${expiresAt} FROM ${channel.deviceTable} WHERE id = ${device.id}
        ON CONFLICT ("deviceId") DO UPDATE SET "messageId" = EXCLUDED."messageId", "messageAt" = EXCLUDED."messageAt",
          "retryAt" = EXCLUDED."retryAt", "expiresAt" = EXCLUDED."expiresAt", "revision" = ${channel.wakeTable}."revision" + 1, "attempts" = 0
        WHERE (${channel.wakeTable}."messageAt", ${channel.wakeTable}."messageId") < (EXCLUDED."messageAt", EXCLUDED."messageId")
      `;
    }
    processed += eligible.length;
    if (kind === 'direct' || eligible.length < size) break;
    cursor = eligible.at(-1).id;
  }
}

async function claim(channel, db, now, requestedLimit) {
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(10, requestedLimit)) : 10;
  return db.$transaction(async (tx) => {
    const ready = await tx.$queryRaw`
      SELECT "deviceId", revision, attempts FROM ${channel.wakeTable}
      WHERE "expiresAt" > ${now} AND "retryAt" <= ${now}
      AND ("leasedUntil" IS NULL OR "leasedUntil" <= ${now})
      ORDER BY "retryAt", "deviceId" LIMIT ${limit} FOR UPDATE SKIP LOCKED
    `;
    const leaseToken = randomUUID();
    await tx[channel.wake].updateMany({
      where: { deviceId: { in: ready.map(({ deviceId }) => deviceId) } },
      data: { leaseToken, leasedUntil: new Date(now.getTime() + leaseLength) },
    });
    return ready.map((row) => ({ ...row, leaseToken }));
  });
}

async function deliver(channel, db, claimRow, transport, key, now) {
  const match = { deviceId: claimRow.deviceId, revision: claimRow.revision, leaseToken: claimRow.leaseToken };
  const current = await db[channel.wake].findFirst({
    where: { ...match, expiresAt: { gt: now } },
    include: {
      device: { include: { user: { select: { accountStatus: true, notificationSettings: true, username: true } } } },
      message: { select: { isDeleted: true, createdAt: true, conversationId: true, senderId: true, content: true, forwardedFromId: true, conversation: { select: { type: true } } } },
    },
  });
  if (!current) return 'superseded';
  const { device, message } = current;
  const member = await db.conversationMember.findUnique({
    where: { userId_conversationId: { userId: device.userId, conversationId: message.conversationId } },
    select: { lastReadAt: true, joinedAt: true, mute: { select: { memberId: true } } },
  });
  const eligible = !message.isDeleted && member && !member.mute && member.lastReadAt < message.createdAt && member.joinedAt <= message.createdAt &&
    device.updatedAt > new Date(now.getTime() - staleDeviceAge) && device.user.accountStatus === 'active' &&
    (channel !== browser || (desktopAllowed(device.user.notificationSettings) && (!device.expiresAt || device.expiresAt > now))) &&
    (message.conversation.type === 'direct'
      ? !await hasDirectBlock(db, message.senderId, device.userId)
      : message.conversation.type === 'group' && groupAllowed(device.user.notificationSettings, device.user.username, message)) &&
    await isAccessSessionActive(device.userId, device.familyId);
  if (!eligible) {
    await db[channel.wake].deleteMany({ where: match });
    return 'skipped';
  }
  let id;
  try { id = channel.decode(device, key); }
  catch {
    await db[channel.wake].deleteMany({ where: match });
    return 'invalid_registration';
  }
  let result;
  try { result = await transport.sendWake(id); } catch { result = { status: 'retryable' }; }
  if (result.status === 'unregistered') {
    await db[channel.device].deleteMany({
      where: { id: device.id, familyId: device.familyId, [channel.registrationHash]: device[channel.registrationHash], updatedAt: device.updatedAt },
    });
  }
  if (['retryable', 'credentials_unavailable'].includes(result.status) && claimRow.attempts + 1 < maximumAttempts) {
    await db[channel.wake].updateMany({
      where: match,
      data: {
        attempts: { increment: 1 }, retryAt: new Date(now.getTime() + 5_000 * 2 ** claimRow.attempts),
        leaseToken: null, leasedUntil: null,
      },
    });
  } else {
    await db[channel.wake].deleteMany({ where: match });
  }
  return result.status;
}

/** Explicit worker pass: does not load credentials or contact a provider unless caller supplies a transport. */
async function drain(channel, db, { transport, key, now = () => new Date(), limit = 10 }) {
  const start = now();
  const expired = await db[channel.wake].findMany({
    where: { expiresAt: { lte: start } }, select: { deviceId: true }, take: 100,
  });
  await db[channel.wake].deleteMany({
    where: { deviceId: { in: expired.map(({ deviceId }) => deviceId) }, expiresAt: { lte: start } },
  });
  const batch = await claim(channel, db, start, limit);
  const summary = {};
  for (const item of batch) {
    let status;
    try { status = await deliver(channel, db, item, transport, key, now()); }
    finally {
      // A new wake can supersede a worker while the provider request is in flight.
      await db[channel.wake].updateMany({
        where: { deviceId: item.deviceId, leaseToken: item.leaseToken },
        data: { leaseToken: null, leasedUntil: null },
      });
    }
    summary[status] = (summary[status] ?? 0) + 1;
  }
  return summary;
}

export const queueDirectWake = (...args) => enqueue(android, 'direct', ...args);
export const queueDirectBrowserWake = (...args) => enqueue(browser, 'direct', ...args);
export const queueGroupWake = (...args) => enqueue(android, 'group', ...args);
export const queueGroupBrowserWake = (...args) => enqueue(browser, 'group', ...args);
export const drainPushWakes = (...args) => drain(android, ...args);
export const drainBrowserWakes = (...args) => drain(browser, ...args);
