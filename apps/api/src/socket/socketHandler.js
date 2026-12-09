import { SOCKET_EVENTS } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { presenceManager } from './presenceManager.js';
import { markDelivered, markRead, syncReceiptsForUser } from '../services/receiptService.js';

const activeRoomPrefix = 'conversation:';
const idFrom = (data) => {
  const id = typeof data === 'string' ? data : data?.conversationId;
  return typeof id === 'string' && id.length > 0 && id.length <= 100 ? id : null;
};

export function setupSocketHandlers(io, socket) {
  const userId = socket.userId;
  const user = socket.user;

  socket.join(`user:${userId}`);
  const typingTimers = new Map();
  let roomRevision = 0;
  const expiryTimer = setTimeout(() => socket.disconnect(true), Math.max(0, socket.data.expiresAt - Date.now()));
  expiryTimer.unref?.();
  if (socket.data.sessionFamily) socket.join(`session:${socket.data.sessionFamily}`);

  void presenceManager.sync(io, socket, true);

  const stopTyping = (conversationId) => {
    const timer = typingTimers.get(conversationId);
    if (!timer) return;
    clearTimeout(timer);
    typingTimers.delete(conversationId);
    socket.to(`${activeRoomPrefix}${conversationId}`).emit(SOCKET_EVENTS.TYPING_INDICATOR, {
      conversationId, userId, username: user.displayName || user.username, isTyping: false,
    });
  };
  socket.on(SOCKET_EVENTS.JOIN_CONVERSATION, async (data, ack) => {
    const conversationId = idFrom(data);
    const respond = typeof ack === 'function' ? ack : () => {};
    const revision = ++roomRevision;
    if (!conversationId) return respond({ success: false, error: 'Conversation ID required' });
    try {
      const member = await prisma.conversationMember.findUnique({
        where: { userId_conversationId: { userId, conversationId } }, select: { userId: true },
      });
      if (revision !== roomRevision || !socket.connected) return;
      if (!member) return respond({ success: false, error: 'Conversation unavailable' });
      for (const room of socket.rooms) {
        if (room.startsWith(activeRoomPrefix) && room !== `${activeRoomPrefix}${conversationId}`) {
          stopTyping(room.slice(activeRoomPrefix.length));
          socket.leave(room);
        }
      }
      await socket.join(`${activeRoomPrefix}${conversationId}`);
      respond({ success: true, conversationId });
    } catch { respond({ success: false, error: 'Could not join conversation' }); }
  });

  socket.on(SOCKET_EVENTS.LEAVE_CONVERSATION, (data, ack) => {
    const conversationId = idFrom(data);
    roomRevision++;
    if (conversationId) {
      stopTyping(conversationId);
      socket.leave(`${activeRoomPrefix}${conversationId}`);
    }
    if (typeof ack === 'function') ack({ success: true });
  });

  socket.on(SOCKET_EVENTS.MESSAGE_DELIVERED, async (data) => {
    const conversationId = idFrom(data);
    const messageId = data?.messageId;
    if (conversationId && typeof messageId === 'string' && messageId.length <= 100) {
      await markDelivered(conversationId, userId, messageId);
    }
  });

  socket.on(SOCKET_EVENTS.MESSAGE_READ, async (data) => {
    const conversationId = idFrom(data);
    if (conversationId && socket.rooms.has(`${activeRoomPrefix}${conversationId}`)) {
      await markRead(conversationId, userId, typeof data?.messageId === 'string' ? data.messageId : undefined);
    }
  });

  socket.on(SOCKET_EVENTS.RECEIPTS_SYNC, async (ack) => {
    if (typeof ack === 'function') ack({ success: true, syncData: await syncReceiptsForUser(userId) });
  });

  socket.on(SOCKET_EVENTS.TYPING_START, (data) => {
    const conversationId = idFrom(data);
    if (!conversationId || !socket.rooms.has(`${activeRoomPrefix}${conversationId}`)) return;
    const prior = typingTimers.get(conversationId);
    if (prior) clearTimeout(prior);
    else socket.to(`${activeRoomPrefix}${conversationId}`).emit(SOCKET_EVENTS.TYPING_INDICATOR, {
      conversationId, userId, username: user.displayName || user.username, isTyping: true,
    });
    const timer = setTimeout(() => stopTyping(conversationId), 5000);
    timer.unref?.();
    typingTimers.set(conversationId, timer);
  });

  socket.on(SOCKET_EVENTS.TYPING_STOP, (data) => {
    const conversationId = idFrom(data);
    if (conversationId) stopTyping(conversationId);
  });

  socket.on('disconnecting', () => {
    clearTimeout(expiryTimer);
    for (const conversationId of typingTimers.keys()) stopTyping(conversationId);
  });

  socket.on(SOCKET_EVENTS.DISCONNECT, () => {
    void presenceManager.sync(io, socket, false);
  });
}
