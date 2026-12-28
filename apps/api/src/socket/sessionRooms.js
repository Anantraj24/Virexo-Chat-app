import { isAccessSessionActive } from '../services/refreshSessionService.js';

const allRooms = (userId) => `bound-sessions:${userId}`;
const oneRoom = (userId, familyId) => `bound-session:${userId}:${familyId}`;

export function trackBoundSocket(socket) {
  if (socket.sessionFamilyId === undefined) return;
  socket.join([allRooms(socket.userId), oneRoom(socket.userId, socket.sessionFamilyId)]);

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
  const room = familyId === undefined ? allRooms(userId) : oneRoom(userId, familyId);
  io.in(room).disconnectSockets(true);
}
