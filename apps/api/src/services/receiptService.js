import prisma from '../config/prisma.js';
import { SOCKET_EVENTS } from '@virexo/shared';
import { getIO } from '../socket/socketServer.js';

async function emitToMembership(conversationId, event, payload) {
  const members = await prisma.conversationMember.findMany({
    where: { conversationId }, select: { userId: true },
  });
  if (members.length) getIO().to(members.map(({ userId }) => `user:${userId}`)).emit(event, payload);
}
const whereMember = (conversationId, userId) => ({ userId_conversationId: { userId, conversationId } });
const validMessageId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;
const hasReadReceipts = (value) => {
  try { return (typeof value === 'string' ? JSON.parse(value) : value)?.readReceipts !== 'nobody'; }
  catch { return true; }
};

export async function markDelivered(conversationId, userId, messageId) {
  try {
    if (messageId != null && !validMessageId(messageId)) return null;
    const member = await prisma.conversationMember.findUnique({ where: whereMember(conversationId, userId) });
    if (!member) return null;
    const target = await prisma.message.findFirst({
      where: { conversationId, ...(messageId ? { id: messageId } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
    });
    if (!target) return member.lastDeliveredAt;
    const changed = await prisma.conversationMember.updateMany({
      where: { conversationId, userId, lastDeliveredAt: { lt: target.createdAt } },
      data: { lastDeliveredAt: target.createdAt },
    });
    if (changed.count) {
      try { await emitToMembership(conversationId, SOCKET_EVENTS.RECEIPT_UPDATE, {
        conversationId, userId, status: 'delivered', lastDeliveredAt: target.createdAt.toISOString(),
      }); } catch { /* The stored cursor is authoritative. */ }
    }
    return changed.count ? target.createdAt : (await prisma.conversationMember.findUnique({
      where: whereMember(conversationId, userId),
    }))?.lastDeliveredAt;
  } catch { return null; }
}

export async function markRead(conversationId, userId, messageId) {
  try {
    if (messageId != null && !validMessageId(messageId)) return null;
    const member = await prisma.conversationMember.findUnique({ where: whereMember(conversationId, userId) });
    if (!member) return null;
    const target = await prisma.message.findFirst({
      where: { conversationId, ...(messageId ? { id: messageId } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { createdAt: true },
    });
    if (messageId && !target) return null;
    let changed = false;
    if (target) {
      changed = await prisma.$transaction(async (tx) => {
        const { count } = await tx.conversationMember.updateMany({
          where: { conversationId, userId, lastReadAt: { lt: target.createdAt } },
          data: { lastReadAt: target.createdAt },
        });
        await tx.conversationMember.updateMany({
          where: { conversationId, userId, lastDeliveredAt: { lt: target.createdAt } },
          data: { lastDeliveredAt: target.createdAt },
        });
        return count > 0;
      });
    }
    const cursor = await prisma.conversationMember.findUnique({
      where: whereMember(conversationId, userId), select: { lastReadAt: true, user: { select: { privacySettings: true } } },
    });
    if (!cursor) return null;
    const unreadCount = await prisma.message.count({
      where: { conversationId, senderId: { not: userId }, createdAt: { gt: cursor.lastReadAt || new Date(0) }, isDeleted: false },
    });
    try {
      getIO().to(`user:${userId}`).emit(SOCKET_EVENTS.UNREAD_UPDATE, { conversationId, unreadCount });
      if (changed && hasReadReceipts(cursor.user?.privacySettings)) {
        await emitToMembership(conversationId, SOCKET_EVENTS.RECEIPT_UPDATE, {
          conversationId, userId, status: 'read', lastReadAt: cursor.lastReadAt.toISOString(),
        });
      }
    } catch { /* The stored cursor is authoritative. */ }
    return { lastReadAt: cursor.lastReadAt, unreadCount };
  } catch { return null; }
}

export async function syncReceiptsForUser(userId) {
  try {
    const conversations = await prisma.conversation.findMany({
      where: { members: { some: { userId } } },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      include: { members: { include: { user: { select: { privacySettings: true } } } } },
    });
    const filters = conversations.map((conv) => {
      const member = conv.members.find((m) => m.userId === userId);
      return member ? { conversationId: conv.id, createdAt: { gt: member.lastReadAt || new Date(0) } } : null;
    }).filter(Boolean);
    const counts = filters.length ? await prisma.message.groupBy({
      by: ['conversationId'],
      where: { senderId: { not: userId }, isDeleted: false, OR: filters },
      _count: { _all: true },
    }) : [];
    const unread = new Map(counts.map((row) => [row.conversationId, row._count._all]));
    const syncData = {};
    for (const conv of conversations) {
      const member = conv.members.find((m) => m.userId === userId);
      if (!member) continue;
      const unreadCount = unread.get(conv.id) || 0;
      syncData[conv.id] = {
        unreadCount, lastReadAt: member.lastReadAt, lastDeliveredAt: member.lastDeliveredAt,
        members: conv.members.map((m) => ({
          userId: m.userId,
          lastReadAt: m.userId === userId || hasReadReceipts(m.user?.privacySettings) ? m.lastReadAt : null,
          lastDeliveredAt: m.lastDeliveredAt,
        })),
      };
    }
    return syncData;
  } catch { return {}; }
}
