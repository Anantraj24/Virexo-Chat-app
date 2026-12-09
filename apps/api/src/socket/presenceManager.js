import { SOCKET_EVENTS } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { logger } from '../utils/logger.js';

export const presenceManager = {
  async sync(io, socket, connecting) {
    const userId = socket.userId;
    const user = socket.user;
    const now = new Date();
    try {
      // With Redis this sees every instance. Reconcile the transition rather than
      // treating each tab or each process as a distinct user.
      const sockets = await io.in(`user:${userId}`).fetchSockets();
      if (connecting ? !socket.connected || sockets.length !== 1 : sockets.length !== 0) return;
      const status = connecting ? 'online' : 'offline';
      const update = await prisma.user.updateMany({
        where: { id: userId, status: { not: status }, lastSeen: { lte: now } },
        data: { status, lastSeen: now },
      });
      if (!update.count || user.privacySettings?.showOnlineStatus === false) return;
      const peers = await prisma.conversationMember.findMany({
        where: { userId: { not: userId }, conversation: { members: { some: { userId } } } },
        distinct: ['userId'], select: { userId: true },
      });
      if (!peers.length) return;
      io.to(peers.map((member) => `user:${member.userId}`)).emit(SOCKET_EVENTS.USER_PRESENCE, {
        userId, username: user.username, status,
        ...(connecting ? { timestamp: now.toISOString() } : user.privacySettings?.showLastSeen === false ? {} : { lastSeen: now.toISOString() }),
      });
    } catch {
      // Presence is best-effort; durable delivery is independent of it.
      logger.warn('Presence update skipped: backing service unavailable');
    }
  },
};
