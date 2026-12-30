import { ACTIVE_MS, callView, expireCall, expiresAt, newDirectCall } from './directCallContract.js';
import { hasDirectBlock } from '../directContactBlocks.js';
import { maySignalCall, nextCallTransition } from './callState.js';

const codes = new Set(['accept', 'cancel', 'decline', 'busy', 'hangup']);
const missing = () => ({ ok: false, code: 'CALL_UNAVAILABLE' });
const busy = () => ({ ok: false, code: 'CALL_BUSY' });
const tooSoon = () => ({ ok: false, code: 'CALL_RATE_LIMIT' });
const success = (call) => ({ ok: true, call });

const millis = (date) => date == null ? null : date.getTime();
const unpack = (call) => ({
  ...call, createdAt: millis(call.createdAt), ringExpiresAt: millis(call.ringExpiresAt),
  acceptedAt: millis(call.acceptedAt), endedAt: millis(call.endedAt),
});
const pack = (call) => Object.fromEntries(Object.entries(call).map(([key, value]) =>
  [key, key.endsWith('At') && value != null ? new Date(value) : value]));

export function createDirectCallService(prisma, { clock = Date.now } = {}) {
  return {
    async start({ conversationId, actor, kind }) {
      if (!actor?.userId || !actor.deviceId || !['audio', 'video'].includes(kind)) return missing();
      return prisma.$transaction(async (tx) => {
        const room = await tx.conversation.findFirst({
          where: { id: conversationId, type: 'direct', members: { some: { userId: actor.userId } } },
          select: { members: { select: { userId: true }, take: 3 } },
        });
        if (!room || room.members.length !== 2) return missing();
        const peer = room.members.find(({ userId }) => userId !== actor.userId)?.userId;
        if (!peer) return missing();
        // Lock both identities in the same order for simultaneous or overlapping calls.
        const users = await tx.$queryRaw`
          SELECT id, "accountStatus" FROM "User"
          WHERE id IN (${actor.userId}, ${peer}) ORDER BY id FOR NO KEY UPDATE
        `;
        if (users.length !== 2 || users.some(({ accountStatus }) => accountStatus !== 'active')
          || await hasDirectBlock(tx, actor.userId, peer)) return missing();
        const live = await tx.$queryRaw`
          SELECT * FROM "DirectCall" WHERE state IN ('ringing', 'active')
          AND ("callerId" IN (${actor.userId}, ${peer}) OR "calleeId" IN (${actor.userId}, ${peer}))
          ORDER BY id FOR UPDATE
        `;
        const now = clock();
        for (const row of live) {
          const patch = expireCall(unpack(row), now);
          if (!patch) return busy();
          await tx.directCall.update({ where: { id: row.id }, data: pack(patch) });
        }
        const recent = await tx.directCall.findFirst({
          where: { callerId: actor.userId, createdAt: { gt: new Date(now - 5_000) } },
          select: { id: true },
        });
        if (recent) return tooSoon();
        const created = await tx.directCall.create({
          data: pack(newDirectCall({ conversationId, callerId: actor.userId, calleeId: peer, callerDeviceId: actor.deviceId, kind, now })),
        });
        return success(callView(unpack(created), actor, now));
      });
    },

    async getOpen(actor) {
      if (!actor?.userId || !actor.deviceId) return null;
      const rows = await prisma.directCall.findMany({
        where: { state: { in: ['ringing', 'active'] }, OR: [{ callerId: actor.userId }, { calleeId: actor.userId }] },
        orderBy: { createdAt: 'desc' }, take: 10,
      });
      const now = clock();
      const row = rows.map(unpack).find((call) => !expireCall(call, now));
      return row ? callView(row, actor, now) : null;
    },

    async history({ actor, before = null, limit = 20 }) {
      if (!actor?.userId || !actor.deviceId || !Number.isInteger(limit) || limit < 1 || limit > 50) return null;
      const now = clock();
      // Only completed or timed-out calls belonging to this account. Do not return live sessions.
      const scope = {
        AND: [
          { OR: [{ callerId: actor.userId }, { calleeId: actor.userId }] },
          { OR: [
            { state: 'ended' },
            { state: 'ringing', ringExpiresAt: { lte: new Date(now) } },
            { state: 'active', acceptedAt: { lte: new Date(now - ACTIVE_MS) } },
          ] },
        ],
      };
      let boundary = null;
      if (before) {
        boundary = await prisma.directCall.findFirst({ where: { ...scope, id: before }, select: { id: true, createdAt: true } });
        if (!boundary) return null;
      }
      const rows = await prisma.directCall.findMany({
        where: boundary ? { AND: [scope, { OR: [
          { createdAt: { lt: boundary.createdAt } },
          { createdAt: boundary.createdAt, id: { lt: boundary.id } },
        ] }] } : scope,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: {
          caller: { select: { id: true, username: true, displayName: true } },
          callee: { select: { id: true, username: true, displayName: true } },
        },
      });
      const calls = rows.slice(0, limit).map(row => {
        const call = unpack(row);
        const expired = expireCall(call, now);
        // A lazy timeout has a deterministic deadline; do not persist history reads or report
        // the time the page happened to be opened as the end of the call.
        const visible = callView(expired ? { ...call, ...expired, endedAt: expiresAt(call) } : call, actor, now);
        const incoming = row.calleeId === actor.userId;
        const peer = incoming ? row.caller : row.callee;
        return {
          id: visible.id, conversationId: visible.conversationId, kind: visible.kind,
          direction: incoming ? 'incoming' : 'outgoing',
          peer, createdAt: visible.createdAt, acceptedAt: visible.acceptedAt, endedAt: visible.endedAt,
          reason: visible.reason, missed: incoming && visible.acceptedAt == null && visible.reason === 'timeout',
        };
      });
      return { calls, next: rows.length > limit ? calls.at(-1).id : null };
    },

    async signalTarget({ callId, actor, kind }) {
      if (!actor?.userId || !actor.deviceId) return null;
      const row = await prisma.directCall.findFirst({
        where: { id: callId, state: 'active', OR: [{ callerId: actor.userId }, { calleeId: actor.userId }] },
        include: { caller: { select: { accountStatus: true } }, callee: { select: { accountStatus: true } } },
      });
      if (!row || [row.caller, row.callee].some(({ accountStatus }) => accountStatus !== 'active')) return null;
      const call = unpack(row);
      if (expireCall(call, clock()) || !maySignalCall(call, actor, kind)) return null;
      return actor.userId === call.callerId
        ? { userId: call.calleeId, familyId: call.calleeDeviceId }
        : { userId: call.callerId, familyId: call.callerDeviceId };
    },

    async get({ callId, actor }) {
      if (!actor?.userId || !actor.deviceId) return missing();
      const row = await prisma.directCall.findFirst({
        where: { id: callId, OR: [{ callerId: actor.userId }, { calleeId: actor.userId }] },
      });
      return row ? success(callView(unpack(row), actor, clock())) : missing();
    },

    async transition({ callId, actor, action }) {
      if (!actor?.userId || !actor.deviceId || !codes.has(action)) return missing();
      return prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw`
          SELECT * FROM "DirectCall" WHERE id = ${callId}
          AND ("callerId" = ${actor.userId} OR "calleeId" = ${actor.userId}) FOR UPDATE
        `;
        if (!locked) return missing();
        const call = unpack(locked);
        const now = clock();
        const expired = expireCall(call, now);
        if (expired) {
          await tx.directCall.update({ where: { id: callId }, data: pack(expired) });
          return { ok: false, code: 'CALL_EXPIRED' };
        }
        const result = nextCallTransition(call, action, actor, now);
        if (!result.ok) return result;
        const updated = await tx.directCall.update({ where: { id: callId }, data: pack(result.patch) });
        return success(callView(unpack(updated), actor, now));
      });
    },
  };
}
