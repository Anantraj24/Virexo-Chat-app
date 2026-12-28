import { SOCKET_EVENTS, parseConversationId, parseDeliveryPayload } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { setupCallSignal } from './callSignalHandler.js';
import { presenceManager } from './presenceManager.js';
import { trackDistributedPresence } from './distributedPresence.js';
import { markDelivered, markRead, syncReceiptsForUser } from '../services/receiptService.js';

function sendAck(ack, result) {
  if (typeof ack === 'function') ack(result);
}

function invalidRoom(ack) {
  sendAck(ack, { success: false, code: 'INVALID_PAYLOAD', error: 'Valid conversation ID required' });
}

export function setupSocketHandlers(io, socket) {
  const userId = socket.userId;
  const user = socket.user;
  const typingTimers = new Map();

  socket.join(`user:${userId}`);
  setupCallSignal(io, socket);

  if (env.SOCKET_REDIS_URL) trackDistributedPresence(socket);
  const { isFirstTab } = env.SOCKET_REDIS_URL ? {} : presenceManager.trackConnect(userId, socket.id);
  if (isFirstTab) {
    presenceManager.updateUserStatusThrottled(userId, 'online');
    io.to(`user:${userId}`).emit(SOCKET_EVENTS.USER_PRESENCE, {
      userId,
      username: user.username,
      status: 'online',
      timestamp: new Date().toISOString(),
    });
  }

  socket.on(SOCKET_EVENTS.JOIN_CONVERSATION, async (data, ack) => {
    const conversationId = parseConversationId(data, { allowLegacyString: true });
    if (!conversationId) return invalidRoom(ack);
    try {
      const member = await prisma.conversationMember.findUnique({
        where: { userId_conversationId: { userId, conversationId } },
        select: { role: true },
      });
      if (!member) {
        return sendAck(ack, { success: false, code: 'NOT_A_MEMBER', error: 'Not a member of conversation' });
      }
      if (!socket.connected) return;
      await socket.join(`conversation:${conversationId}`);
      sendAck(ack, { success: true, conversationId });
    } catch {
      sendAck(ack, { success: false, code: 'CHAT_UNAVAILABLE', error: 'Could not join conversation' });
    }
  });

  function typingUpdate(conversationId, isTyping) {
    const room = `conversation:${conversationId}`;
    if (!socket.rooms.has(room)) return;
    socket.to(room).emit(SOCKET_EVENTS.TYPING_INDICATOR, {
      conversationId,
      userId,
      username: user.displayName || user.username,
      isTyping,
    });
  }

  function stopTyping(conversationId) {
    const timer = typingTimers.get(conversationId);
    if (!timer) return;
    clearTimeout(timer);
    typingTimers.delete(conversationId);
    typingUpdate(conversationId, false);
  }

  socket.on(SOCKET_EVENTS.LEAVE_CONVERSATION, async (data, ack) => {
    const conversationId = parseConversationId(data, { allowLegacyString: true });
    if (!conversationId) return invalidRoom(ack);
    stopTyping(conversationId);
    try {
      await socket.leave(`conversation:${conversationId}`);
      sendAck(ack, { success: true });
    } catch {
      sendAck(ack, { success: false, code: 'CHAT_UNAVAILABLE', error: 'Could not leave conversation' });
    }
  });

  socket.on(SOCKET_EVENTS.MESSAGE_DELIVERED, async (data) => {
    const ids = parseDeliveryPayload(data);
    if (ids) await markDelivered(ids.conversationId, userId, ids.messageId);
  });

  socket.on(SOCKET_EVENTS.MESSAGE_READ, async (data) => {
    const conversationId = parseConversationId(data);
    if (conversationId) await markRead(conversationId, userId);
  });

  socket.on(SOCKET_EVENTS.RECEIPTS_SYNC, async (ack) => {
    if (typeof ack !== 'function') return;
    const syncData = await syncReceiptsForUser(userId);
    if (syncData === null) {
      return sendAck(ack, { success: false, code: 'CHAT_UNAVAILABLE', error: 'Could not sync receipts' });
    }
    sendAck(ack, { success: true, syncData });
  });

  socket.on(SOCKET_EVENTS.TYPING_START, (data) => {
    const conversationId = parseConversationId(data);
    if (!conversationId || !socket.rooms.has(`conversation:${conversationId}`)) return;

    const existing = typingTimers.get(conversationId);
    if (existing) {
      existing.refresh();
      return;
    }

    typingUpdate(conversationId, true);
    const timer = setTimeout(() => stopTyping(conversationId), 5000);
    timer.unref();
    typingTimers.set(conversationId, timer);
  });

  socket.on(SOCKET_EVENTS.TYPING_STOP, (data) => {
    const conversationId = parseConversationId(data);
    if (conversationId) stopTyping(conversationId);
  });

  socket.on('disconnecting', () => {
    for (const conversationId of typingTimers.keys()) stopTyping(conversationId);
  });

  socket.on(SOCKET_EVENTS.DISCONNECT, () => {
    if (env.SOCKET_REDIS_URL) return;
    const { isLastTab } = presenceManager.trackDisconnect(userId, socket.id);
    if (isLastTab) {
      const now = new Date();
      presenceManager.updateUserStatusThrottled(userId, 'offline');
      io.to(`user:${userId}`).emit(SOCKET_EVENTS.USER_PRESENCE, {
        userId,
        username: user.username,
        status: 'offline',
        lastSeen: now.toISOString(),
      });
    }
  });
}