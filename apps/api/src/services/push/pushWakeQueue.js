import { randomUUID } from 'node:crypto';
import { isAccessSessionActive } from '../refreshSessionService.js';
import { openRegistration } from './sealedRegistration.js';

const minutes = (n) => n * 60_000;
const leaseLength = minutes(2);
const maximumDelay = minutes(5);
const staleDeviceAge = minutes(30 * 24 * 60);
const maximumAttempts = 4;

export async function queueDirectWake(db, message, now = new Date()) {
  const eligible = await db.pushDevice.findMany({
    where: {
      userId: { not: message.senderId }, updatedAt: { gt: new Date(now.getTime() - staleDeviceAge) },
      user: { accountStatus: 'active', conversationMemberships: {
        some: { conversationId: message.conversationId, lastReadAt: { lt: message.createdAt }, conversation: { type: 'direct' } },
      } },
    },
    select: { id: true, userId: true, familyId: true },
    orderBy: { updatedAt: 'desc' }, take: 10,
  });
  const expiresAt = new Date(now.getTime() + maximumDelay);
  for (const device of eligible) {
    if (!await isAccessSessionActive(device.userId, device.familyId)) continue;
    await db.$executeRaw`
      INSERT INTO "PushWake" ("deviceId", "messageId", "messageAt", "retryAt", "expiresAt")
      SELECT id, ${message.id}, ${message.createdAt}, ${now}, ${expiresAt} FROM "PushDevice" WHERE id = ${device.id}
      ON CONFLICT ("deviceId") DO UPDATE SET "messageId" = EXCLUDED."messageId", "messageAt" = EXCLUDED."messageAt",
        "retryAt" = EXCLUDED."retryAt", "expiresAt" = EXCLUDED."expiresAt", "revision" = "PushWake"."revision" + 1, "attempts" = 0
      WHERE ("PushWake"."messageAt", "PushWake"."messageId") < (EXCLUDED."messageAt", EXCLUDED."messageId")
    `;
  }
}

async function claim(db, now, requestedLimit) {
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(10, requestedLimit)) : 10;
  return db.$transaction(async (tx) => {
    const ready = await tx.$queryRaw`
      SELECT "deviceId", revision, attempts FROM "PushWake"
      WHERE "expiresAt" > ${now} AND "retryAt" <= ${now}
      AND ("leasedUntil" IS NULL OR "leasedUntil" <= ${now})
      ORDER BY "retryAt", "deviceId" LIMIT ${limit} FOR UPDATE SKIP LOCKED
    `;
    const leaseToken = randomUUID();
    await tx.pushWake.updateMany({
      where: { deviceId: { in: ready.map(({ deviceId }) => deviceId) } },
      data: { leaseToken, leasedUntil: new Date(now.getTime() + leaseLength) },
    });
    return ready.map((row) => ({ ...row, leaseToken }));
  });
}

async function deliver(db, claimRow, transport, key, now) {
  const match = { deviceId: claimRow.deviceId, revision: claimRow.revision, leaseToken: claimRow.leaseToken };
  const current = await db.pushWake.findFirst({
    where: { ...match, expiresAt: { gt: now } },
    include: {
      device: { include: { user: { select: { accountStatus: true } } } },
      message: { select: { isDeleted: true, createdAt: true, conversationId: true } },
    },
  });
  if (!current) return 'superseded';
  const { device, message } = current;
  const member = await db.conversationMember.findUnique({
    where: { userId_conversationId: { userId: device.userId, conversationId: message.conversationId } },
    select: { lastReadAt: true },
  });
  const eligible = !message.isDeleted && member && member.lastReadAt < message.createdAt &&
    device.updatedAt > new Date(now.getTime() - staleDeviceAge) && device.user.accountStatus === 'active' &&
    await isAccessSessionActive(device.userId, device.familyId);
  if (!eligible) {
    await db.pushWake.deleteMany({ where: match });
    return 'skipped';
  }
  let id;
  try { id = openRegistration(device.sealedIdentifier, device.userId, device.familyId, key); }
  catch {
    await db.pushWake.deleteMany({ where: match });
    return 'invalid_registration';
  }
  let result;
  try { result = await transport.sendWake(id); } catch { result = { status: 'retryable' }; }
  if (result.status === 'unregistered') {
    await db.pushDevice.deleteMany({
      where: { id: device.id, familyId: device.familyId, identifierHash: device.identifierHash, updatedAt: device.updatedAt },
    });
  }
  if (['retryable', 'credentials_unavailable'].includes(result.status) && claimRow.attempts + 1 < maximumAttempts) {
    await db.pushWake.updateMany({
      where: match,
      data: {
        attempts: { increment: 1 }, retryAt: new Date(now.getTime() + 5_000 * 2 ** claimRow.attempts),
        leaseToken: null, leasedUntil: null,
      },
    });
  } else {
    await db.pushWake.deleteMany({ where: match });
  }
  return result.status;
}

/** Explicit worker pass: does not load credentials or contact a provider unless caller supplies a transport. */
export async function drainPushWakes(db, { transport, key, now = () => new Date(), limit = 10 }) {
  const start = now();
  const expired = await db.pushWake.findMany({
    where: { expiresAt: { lte: start } }, select: { deviceId: true }, take: 100,
  });
  await db.pushWake.deleteMany({
    where: { deviceId: { in: expired.map(({ deviceId }) => deviceId) }, expiresAt: { lte: start } },
  });
  const batch = await claim(db, start, limit);
  const summary = {};
  for (const item of batch) {
    let status;
    try { status = await deliver(db, item, transport, key, now()); }
    finally {
      // A new wake can supersede a worker while the provider request is in flight.
      await db.pushWake.updateMany({
        where: { deviceId: item.deviceId, leaseToken: item.leaseToken },
        data: { leaseToken: null, leasedUntil: null },
      });
    }
    summary[status] = (summary[status] ?? 0) + 1;
  }
  return summary;
}
