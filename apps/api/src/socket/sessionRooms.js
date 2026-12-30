import { isAccessSessionActive } from '../services/refreshSessionService.js';

export const sessionAccountRoom = (userId) => `bound-sessions:${userId}`;
export const sessionFamilyRoom = (userId, familyId) => `bound-session:${userId}:${familyId}`;

export function trackBoundSocket(socket) {
  socket.join(sessionAccountRoom(socket.userId));
  if (socket.sessionFamilyId !== undefined) socket.join(sessionFamilyRoom(socket.userId, socket.sessionFamilyId));

  async function active() {
    try {
      return await isAccessSessionActive(socket.userId, socket.sessionFamilyId);
    } catch {
      return false;
    }
  }

  // Verify again after joining so a revocation racing with the handshake is not lost.
  void active().then((allowed) => {
    if (!allowed && socket.connected) socket.disconnect(true);
  });
  socket.use(async (_packet, next) => {
    if (await active()) {
      if (socket.connected) next();
    } else if (socket.connected) {
      socket.disconnect(true);
    }
  });
}

export function closeBoundSockets(io, userId, familyId) {
  const room = familyId === undefined ? sessionAccountRoom(userId) : sessionFamilyRoom(userId, familyId);
  io.in(room).disconnectSockets(true);
}
