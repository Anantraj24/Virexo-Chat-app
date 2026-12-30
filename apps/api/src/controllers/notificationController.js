import prisma from '../config/prisma.js';
import { createApiResponse, SOCKET_EVENTS } from '@virexo/shared';
import { getIO } from '../socket/socketServer.js';

export const getNotifications = async (req, res, next) => {
  try {
    const { cursor, limit = 20 } = req.query;
    const currentUserId = req.user.id || req.user.id;
    
    const where = { recipientId: currentUserId };

    if (cursor) {
      where.createdAt = { lt: new Date(cursor) };
    }

    const maxLimit = parseInt(limit, 10);

    const notifications = await prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: maxLimit,
      include: {
        actor: {
          select: { id: true, username: true, displayName: true, avatarUrl: true }
        }
      }
    });

    const nextCursor =
      notifications.length > 0
        ? notifications[notifications.length - 1].createdAt.toISOString()
        : null;

    const hasNextPage = notifications.length === maxLimit;

    const unreadCount = await prisma.notification.count({
      where: {
        recipientId: currentUserId,
        isRead: false,
      }
    });

    res.status(200).json(
      createApiResponse(true, {
        notifications,
        unreadCount,
        pagination: { nextCursor, hasNextPage },
      })
    );
  } catch (error) {
    next(error);
  }
};

export const getUnreadCount = async (req, res, next) => {
  try {
    const currentUserId = req.user.id || req.user.id;
    const unreadCount = await prisma.notification.count({
      where: {
        recipientId: currentUserId,
        isRead: false,
      }
    });

    res.status(200).json(createApiResponse(true, { unreadCount }));
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (req, res, next) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    // First check if it exists and belongs to the user
    const existing = await prisma.notification.findUnique({
      where: { id }
    });

    if (!existing || existing.recipientId !== currentUserId) {
      return res.status(404).json(createApiResponse(false, null, 'Notification not found'));
    }

    const notification = await prisma.notification.update({
      where: { id },
      data: { isRead: true }
    });

    try {
      const io = getIO();
      io.to(`user:${currentUserId}`).emit(SOCKET_EVENTS.NOTIFICATION_READ, {
        notificationId: notification.id,
      });
    } catch {
      // Socket server may not be running in tests
    }

    res.status(200).json(createApiResponse(true, { notification }));
  } catch (error) {
    next(error);
  }
};

export const markAllAsRead = async (req, res, next) => {
  try {
    const currentUserId = req.user.id || req.user.id;
    
    await prisma.notification.updateMany({
      where: { recipientId: currentUserId, isRead: false },
      data: { isRead: true }
    });

    try {
      const io = getIO();
      io.to(`user:${currentUserId}`).emit(SOCKET_EVENTS.NOTIFICATION_READ, {
        all: true,
      });
    } catch {
      // Socket server may not be running in tests
    }

    res.status(200).json(createApiResponse(true, { message: 'All notifications marked as read' }));
  } catch (error) {
    next(error);
  }
};

// New message-derived notifications must respect the recipient's current
// account and conversation access. Legacy missing preference keeps the default.
function mentionsAllowed(settings) {
  try {
    const value = typeof settings === 'string' ? JSON.parse(settings) : settings;
    return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
      (value.notifyOnMention === undefined || value.notifyOnMention === true));
  } catch {
    return false;
  }
}

async function visibleMessageRecipient(tx, entityId, recipientId) {
  const message = await tx.message.findFirst({
    where: { id: entityId, isDeleted: false, conversation: { members: { some: { userId: recipientId } } } },
    select: { conversationId: true },
  });
  if (!message) return false;
  return lockConversationRecipient(tx, message.conversationId, recipientId);
}
async function lockConversationRecipient(tx, conversationId, recipientId) {
  const members = await tx.$queryRaw`
    SELECT "id" FROM "ConversationMember"
    WHERE "conversationId" = ${conversationId} AND "userId" = ${recipientId}
    FOR KEY SHARE
  `;
  return members.length !== 0;
}

// Track in-flight work so isolated test cleanup can await actual notification
// completion rather than truncating tables underneath fire-and-forget writes.
const pendingNotifications = new Set();
export async function drainNotifications() {
  while (pendingNotifications.size) await Promise.allSettled([...pendingNotifications]);
}

export function triggerNotification(input) {
  const job = deliverNotification(input);
  pendingNotifications.add(job);
  void job.finally(() => pendingNotifications.delete(job));
  return job;
}

// Core message operations remain committed even if notification delivery fails.
async function deliverNotification({
  recipientId, actorId, type, entityId, entityModel, content,
}) {
  if (!recipientId || !actorId || recipientId === actorId) return null;
  try {
    const result = await prisma.$transaction(async tx => {
      // Serialize notifications for a recipient, including preference checks.
      const [recipient] = await tx.$queryRaw`
        SELECT "id", "notificationSettings" FROM "User"
        WHERE "id" = ${recipientId} AND "accountStatus" = 'active' FOR NO KEY UPDATE
      `;
      if (!recipient || (type === 'mention' && !mentionsAllowed(recipient.notificationSettings))) return null;
      if (entityModel === 'Message' && !await visibleMessageRecipient(tx, entityId, recipientId)) return null;
      if (entityModel === 'Conversation' && !await lockConversationRecipient(tx, entityId, recipientId)) return null;
      const existing = await tx.notification.findFirst({
        where: { recipientId, actorId, type, entityId, isRead: false },
      });
      if (existing) return { notification: existing, created: false };
      const notification = await tx.notification.create({
        data: { recipientId, actorId, type, entityId, entityModel, content },
        include: { actor: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
      });
      return { notification, created: true };
    });
    if (!result) return null;
    if (result.created) {
      const recipient = await prisma.user.findFirst({
        where: { id: recipientId, accountStatus: 'active' }, select: { notificationSettings: true },
      });
      if (!recipient || type === 'mention' && !mentionsAllowed(recipient.notificationSettings)) return result.notification;
      if (entityModel === 'Message' && !await prisma.message.findFirst({
        where: { id: entityId, isDeleted: false, conversation: { members: { some: { userId: recipientId } } } },
        select: { id: true },
      })) return result.notification;
      if (entityModel === 'Conversation' && !await prisma.conversationMember.findUnique({
        where: { userId_conversationId: { userId: recipientId, conversationId: entityId } }, select: { id: true },
      })) return result.notification;
      try {
        const io = getIO();
        io.to(`user:${recipientId}`).emit(SOCKET_EVENTS.NOTIFICATION_NEW, { notification: result.notification });
      } catch {
        // Socket server may not be present in tests.
      }
    }
    return result.notification;
  } catch {
    return null;
  }
}
