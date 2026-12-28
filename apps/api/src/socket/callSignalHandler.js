import { SOCKET_EVENTS } from '@virexo/shared';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { createDirectCallService } from '../services/calls/directCallService.js';
import { isAccessSessionActive } from '../services/refreshSessionService.js';
import { sessionAccountRoom, sessionFamilyRoom } from './sessionRooms.js';

const calls = createDirectCallService(prisma);
const validId = (id) => typeof id === 'string' && /^[a-z0-9_-]{1,100}$/i.test(id);
const fail = (code = 'CALL_UNAVAILABLE') => ({ success: false, code });

function parseSignal(input) {
  const { callId, kind, description } = input ?? {};
  if (!validId(callId) || typeof description !== 'object' || !description) return null;
  if (kind === 'offer' || kind === 'answer') {
    const { sdp } = description;
    if (typeof sdp !== 'string' || sdp.length > 24_000 || !sdp.startsWith('v=0')) return null;
    return { callId, kind, description: { sdp } };
  }
  if (kind !== 'ice') return null;
  const { candidate, sdpMid = null, sdpMLineIndex = null, usernameFragment = null } = description;
  if (typeof candidate !== 'string' || !candidate.startsWith('candidate:') || candidate.length > 2_048
      || (sdpMid !== null && (typeof sdpMid !== 'string' || sdpMid.length > 64))
      || (sdpMLineIndex !== null && (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 63))
      || (usernameFragment !== null && (typeof usernameFragment !== 'string' || usernameFragment.length > 256))
      || (sdpMid === null && sdpMLineIndex === null)) return null;
  return { callId, kind, description: { candidate, sdpMid, sdpMLineIndex, usernameFragment } };
}

export function notifyCallChanged(io, call) {
  io.to([sessionAccountRoom(call.callerId), sessionAccountRoom(call.calleeId)])
    .emit(SOCKET_EVENTS.CALL_CHANGED, { callId: call.id });
}

export function setupCallSignal(io, socket) {
  if (!env.DIRECT_CALLS_ENABLED || !socket.sessionFamilyId) return;
  let windowStarted = Date.now();
  let count = 0;
  socket.on(SOCKET_EVENTS.CALL_SIGNAL, async (raw, ack) => {
    if (typeof ack !== 'function') return;
    if (!env.DIRECT_CALLS_ENABLED) return ack(fail());
    const now = Date.now();
    if (now - windowStarted > 60_000) { windowStarted = now; count = 0; }
    if (++count > 128) return ack(fail('CALL_SIGNAL_LIMIT'));
    const signal = parseSignal(raw);
    if (!signal) return ack(fail('INVALID_CALL_SIGNAL'));
    try {
      const target = await calls.signalTarget({
        callId: signal.callId, kind: signal.kind,
        actor: { userId: socket.userId, deviceId: socket.sessionFamilyId },
      });
      if (!target?.familyId || !socket.connected || !await isAccessSessionActive(target.userId, target.familyId)) {
        return ack(fail());
      }
      io.to(sessionFamilyRoom(target.userId, target.familyId)).emit(SOCKET_EVENTS.CALL_SIGNAL, signal);
      return ack({ success: true });
    } catch {
      return ack(fail());
    }
  });
}
