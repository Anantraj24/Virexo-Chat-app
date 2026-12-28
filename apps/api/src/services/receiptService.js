import prisma from '../config/prisma.js';
import { SOCKET_EVENTS } from '@virexo/shared';
import { receiptMembersInclude, sharesReceipts, visibleReceiptCursor } from './receiptVisibility.js';
import { advanceReceiptCursor } from './receiptCursor.js';
import { getIO } from '../socket/socketServer.js';

export async function markDelivered(conversationId, userId, messageId) {
  try {
    let targetDate = new Date();
    if (messageId) {
      const msg = await prisma.message.findFirst({
        where: { id: messageId, conversationId, isDeleted: false },
        select: { createdAt: true },
      });
      if (!msg) return null;
      targetDate = msg.createdAt;
    }

    const [member] = await advanceReceiptCursor(prisma, { conversationId, userId, date: targetDate });
    if (!member) return null;

    try {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { privacySettings: true } });
      if (user && sharesReceipts(user.privacySettings)) {
        getIO().to(`conversation:${conversationId}`).emit(SOCKET_EVENTS.RECEIPT_UPDATE, {
          conversationId, userId, status: 'delivered', lastDeliveredAt: member.lastDeliveredAt.toISOString(),
        });
      }
    } catch {
      // Persisted receipts remain available even without a socket transport.
    }

    return member.lastDeliveredAt;
  } catch {
    return null;
  }
}

export async function markRead(conversationId, userId) {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { privacySettings: true } });
    if (!user) return null;
    const [member] = await advanceReceiptCursor(prisma, { conversationId, userId, date: new Date(), read: true });
    if (!member) return null;
    const { lastReadAt } = member;

    // Calculate unread count for current user
    const unreadCount = await prisma.message.count({
      where: {
        conversationId,
        senderId: { not: userId },
        createdAt: { gt: lastReadAt },
        isDeleted: false,
      }
    });

    try {
      const io = getIO();

      // Emit updated unread count to user's personal room
      io.to(`user:${userId}`).emit(SOCKET_EVENTS.UNREAD_UPDATE, {
        conversationId,
        unreadCount,
      });

      if (sharesReceipts(user.privacySettings)) {
        io.to(`conversation:${conversationId}`).emit(SOCKET_EVENTS.RECEIPT_UPDATE, {
          conversationId,
          userId,
          status: 'read',
          lastReadAt: lastReadAt.toISOString(),
        });
      }
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    return { lastReadAt, unreadCount };
  } catch {
    return null;
  }
}

export async function syncReceiptsForUser(userId) {
  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        members: {
          some: { userId }
        }
      },
      include: { members: receiptMembersInclude }
    });
    
    const syncData = {};

    for (const conv of conversations) {
      const member = conv.members.find((m) => m.userId === userId);
      if (!member) continue;

      const unreadCount = await prisma.message.count({
        where: {
          conversationId: conv.id,
          senderId: { not: userId },
          createdAt: { gt: member.lastReadAt || new Date(0) },
          isDeleted: false,
        }
      });

      syncData[conv.id] = {
        unreadCount,
        lastReadAt: member.lastReadAt,
        lastDeliveredAt: member.lastDeliveredAt,
        members: conv.members.map((m) => visibleReceiptCursor(m, userId)),
      };
    }

    return syncData;
  } catch {
    return null;
  }
}
