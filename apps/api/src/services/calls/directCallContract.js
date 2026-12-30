const RING_MS = 30_000;
export const ACTIVE_MS = 4 * 60 * 60 * 1000;
const kinds = new Set(['audio', 'video']);

export function newDirectCall({ conversationId, callerId, calleeId, callerDeviceId, kind, now }) {
  if (![conversationId, callerId, calleeId, callerDeviceId].every((value) => typeof value === 'string' && value.length > 0)
      || callerId === calleeId || !kinds.has(kind) || !Number.isFinite(now)) {
    throw new TypeError('Invalid direct call.');
  }
  return {
    conversationId, callerId, calleeId, callerDeviceId, kind, state: 'ringing',
    createdAt: now, ringExpiresAt: now + RING_MS, calleeDeviceId: null,
    acceptedAt: null, endedAt: null, reason: null,
  };
}

export function expiresAt(call) {
  if (call.state === 'ringing') return call.ringExpiresAt;
  if (call.state === 'active') return call.acceptedAt + ACTIVE_MS;
  return null;
}

export function expireCall(call, now) {
  const deadline = expiresAt(call);
  return deadline !== null && now >= deadline
    ? { state: 'ended', endedAt: now, reason: 'timeout' } : null;
}

export function callView(call, actor, now) {
  if (actor?.userId !== call.callerId && actor?.userId !== call.calleeId) return null;
  const visible = { ...call, ...expireCall(call, now) };
  const selectedSession = visible.state === 'active' && Boolean(actor.deviceId) && (
    actor.userId === visible.callerId
      ? actor.deviceId === visible.callerDeviceId
      : actor.deviceId === visible.calleeDeviceId
  );
  const { id, conversationId, callerId, calleeId, kind, state, createdAt, ringExpiresAt, acceptedAt, endedAt, reason } = visible;
  return { id, conversationId, callerId, calleeId, kind, state, createdAt, ringExpiresAt, acceptedAt, endedAt, reason,
    selectedSession };
}
