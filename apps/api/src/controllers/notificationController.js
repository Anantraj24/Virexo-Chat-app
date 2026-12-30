import prisma from '../config/prisma.js';
import { Prisma } from '@prisma/client';
import { BadRequestError } from '../utils/errors.js';
import { createApiResponse, SOCKET_EVENTS } from '@virexo/shared';
import { hasDirectBlock } from '../services/directContactBlocks.js';
import { getIO } from '../socket/socketServer.js';

// Historical notices can contain private message or group context. Re-evaluate
// access in the same statement as the read/write. A new membership does not
// resurrect notifications from an earlier membership.
const visibleFor = userId => Prisma.sql`
  n."recipientId" = ${userId} AND (
    (n."entityModel" = 'Message' AND EXISTS (
      SELECT 1 FROM "Message" m JOIN "ConversationMember" cm
        ON cm."conversationId" = m."conversationId"
      WHERE m."id" = n."entityId" AND NOT m."isDeleted"
        AND cm."userId" = ${userId} AND cm."joinedAt" <= n."createdAt"
    )) OR
    (n."entityModel" = 'Conversation' AND EXISTS (
      SELECT 1 FROM "ConversationMember" cm
      WHERE cm."conversationId" = n."entityId"
        AND cm."userId" = ${userId} AND cm."joinedAt" <= n."createdAt"
    ))
  )
`;

const pageFilters = query => {
  const { cursor, cursorId, limit = '20' } = query;
  const size = typeof limit === 'string' && /^[0-9]{1,3}$/.test(limit) ? Number(limit) : 0;
  const timestamp = typeof cursor === 'string' && cursor.length <= 40 ? new Date(cursor) : null;
  if (size < 1 || size > 100 || (cursor !== undefined && (!timestamp || !Number.isFinite(+timestamp))) ||
      (cursorId !== undefined && (cursor === undefined || typeof cursorId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(cursorId)))) {
    throw new BadRequestError('Invalid notification page.', 'INVALID_NOTIFICATION_PAGE');
  }
  const boundary = cursor === undefined ? Prisma.empty : cursorId === undefined
    ? Prisma.sql`AND n."createdAt" < ${timestamp}`
    : Prisma.sql`AND (n."createdAt" < ${timestamp} OR (n."createdAt" = ${timestamp} AND n."id" < ${cursorId}))`;
  return { size, boundary };
};

async function countVisibleUnread(db, visibility) {
  const [result] = await db.$queryRaw`
    SELECT COUNT(*)::int AS count FROM "Notification" n WHERE ${visibility} AND NOT n."isRead"
  `;
  return result.count;
}

export const getNotifications = async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { size, boundary } = pageFilters(req.query);
    const visibility = visibleFor(req.user.id);
    const { rows, unreadCount } = await prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw`
        SELECT n.*, jsonb_build_object('id', a."id", 'username', a."username",
          'displayName', a."displayName", 'avatarUrl', a."avatarUrl") AS actor
        FROM "Notification" n JOIN "User" a ON a."id" = n."actorId"
        WHERE ${visibility} ${boundary}
        ORDER BY n."createdAt" DESC, n."id" DESC LIMIT ${size + 1}
      `;
      return { rows, unreadCount: await countVisibleUnread(tx, visibility) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const notifications = rows.slice(0, size);
    const last = notifications.at(-1);
    res.status(200).json(createApiResponse(true, {
      notifications, unreadCount,
      pagination: { nextCursor: last?.createdAt.toISOString() ?? null,
        nextCursorId: last?.id ?? null, hasNextPage: rows.length > size },
    }));
  } catch (error) {
    next(error);
  }
};

export const getUnreadCount = async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const unreadCount = await countVisibleUnread(prisma, visibleFor(req.user.id));
    res.status(200).json(createApiResponse(true, { unreadCount }));
  } catch (error) {
    next(error);
  }
};

export const markAsRead = async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const currentUserId = req.user.id;
    const [notification] = await prisma.$queryRaw`
      UPDATE "Notification" n SET "isRead" = true, "updatedAt" = NOW()
      WHERE n."id" = ${req.params.id} AND ${visibleFor(currentUserId)} RETURNING n.*
    `;
    if (!notification) return res.status(404).json(createApiResponse(false, null, 'Notification not found'));

    try {
      getIO().to(`user:${currentUserId}`).emit(SOCKET_EVENTS.NOTIFICATION_READ, { notificationId: notification.id });
    } catch {
      // Socket server may not be running in tests.
    }
    res.status(200).json(createApiResponse(true, { notification }));
  } catch (error) {
    next(error);
  }
};

export const markAllAsRead = async (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const currentUserId = req.user.id;
    await prisma.$executeRaw`
      UPDATE "Notification" n SET "isRead" = true, "updatedAt" = NOW()
      WHERE ${visibleFor(currentUserId)} AND NOT n."isRead"
    `;
    try {
      getIO().to(`user:${currentUserId}`).emit(SOCKET_EVENTS.NOTIFICATION_READ, { all: true });
    } catch {
      // Socket server may not be running in tests.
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

async function visibleMessageRecipient(tx, entityId, recipientId, actorId) {
  const message = await tx.message.findFirst({
    where: { id: entityId, isDeleted: false, conversation: { members: { some: { userId: recipientId } } } },
    select: { conversationId: true, conversation: { select: { type: true } } },
  });
  if (!message || (message.conversation.type === 'direct' && await hasDirectBlock(tx, recipientId, actorId))) return false;
  // The same member row is locked by the mute setter. Check the preference
  // only after taking the lock so new message notices respect committed changes.
  const [member] = await tx.$queryRaw`
    SELECT "id" FROM "ConversationMember"
    WHERE "conversationId" = ${message.conversationId} AND "userId" = ${recipientId}
    FOR SHARE
  `;
  if (!member) return false;
  return !await tx.conversationMute.findUnique({ where: { memberId: member.id }, select: { memberId: true } });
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
      if (entityModel === 'Message' && !await visibleMessageRecipient(tx, entityId, recipientId, actorId)) return null;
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
      if (entityModel === 'Message') {
        const visibleMessage = await prisma.message.findFirst({
          where: { id: entityId, isDeleted: false, conversation: { members: { some: { userId: recipientId, mute: { is: null } } } } },
          select: { conversation: { select: { type: true } } },
        });
        if (!visibleMessage || (visibleMessage.conversation.type === 'direct' && await hasDirectBlock(prisma, recipientId, actorId))) {
          return result.notification;
        }
      }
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
