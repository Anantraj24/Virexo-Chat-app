const signallingKinds = new Set(['offer', 'answer', 'ice']);
const pass = (patch) => ({ ok: true, patch });
const reject = (code) => ({ ok: false, code });

export function nextCallTransition(call, action, actor, now) {
  if (!call || !Number.isFinite(now) || now < call.createdAt) return reject('CALL_UNAVAILABLE');
  if (action === 'expire') {
    return actor == null && call.state === 'ringing' && now >= call.ringExpiresAt
      ? pass({ state: 'ended', endedAt: now, reason: 'timeout' }) : reject('CALL_UNAVAILABLE');
  }
  const caller = actor?.userId === call.callerId;
  const callee = actor?.userId === call.calleeId;
  if (!caller && !callee) return reject('CALL_UNAVAILABLE');

  if (call.state === 'ringing') {
    if (now >= call.ringExpiresAt) return reject('CALL_EXPIRED');
    if (action === 'accept' && callee && actor.deviceId) {
      return pass({ state: 'active', acceptedAt: now, calleeDeviceId: actor.deviceId });
    }
    if ((action === 'decline' || action === 'busy') && callee) {
      return pass({ state: 'ended', endedAt: now, reason: action === 'busy' ? 'busy' : 'declined' });
    }
    if (action === 'cancel' && caller && actor.deviceId === call.callerDeviceId) {
      return pass({ state: 'ended', endedAt: now, reason: 'cancelled' });
    }
  }
  if (call.state === 'active' && action === 'hangup') {
    if ((caller && actor.deviceId === call.callerDeviceId) ||
        (callee && actor.deviceId === call.calleeDeviceId)) {
      return pass({ state: 'ended', endedAt: now, reason: 'hangup' });
    }
  }
  return reject('CALL_TRANSITION_DENIED');
}

export function maySignalCall(call, actor, kind) {
  if (!call || call.state !== 'active' || !signallingKinds.has(kind)) return false;
  const caller = actor?.userId === call.callerId && actor?.deviceId === call.callerDeviceId;
  const callee = actor?.userId === call.calleeId && actor?.deviceId === call.calleeDeviceId;
  if (!caller && !callee) return false;
  return kind === 'ice' || (kind === 'offer' ? caller : callee);
}
