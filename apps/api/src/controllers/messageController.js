import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError, NotFoundError, ForbiddenError, BadRequestError } from '../utils/errors.js';
import { canPostInConversation, createApiResponse, SOCKET_EVENTS } from '@virexo/shared';
import { receiptMembersInclude, visibleReceiptCursor } from '../services/receiptVisibility.js';
import { advanceReceiptCursor } from '../services/receiptCursor.js';
import { markRead } from '../services/receiptService.js';
import { getIO } from '../socket/socketServer.js';
import { deleteResource } from '../services/cloudinary.js';
import { deleteMessageAttachments } from '../services/privateMediaCleanup.js';
import { claimPrivateDrafts, isPrivateAttachment, privateMediaEnabled } from '../services/privateAttachmentService.js';
import { denyBlockedDirectPost, lockDirectRecipient } from '../services/directContactBlocks.js';
import { queueDirectWake, queueDirectBrowserWake, queueGroupWake, queueGroupBrowserWake } from '../services/push/pushWakeQueue.js';
import { triggerNotification } from './notificationController.js';

const DELETE_FOR_EVERYONE_WINDOW_MS = 2 * 60 * 1000;

const messageInclude = {
  sender: {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      role: true
    }
  },
  attachments: true,
  reactions: true,
  audit: true
};

async function verifyMessageAccess(messageId, currentUserId) {
  const message = await prisma.message.findUnique({
    where: { id: messageId },
    include: {
      conversation: {
        include: { members: true }
      },
      ...messageInclude
    }
  });

  if (!message) {
    throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
  }

  const conversation = message.conversation;
  const member = conversation.members.find((m) => m.userId === currentUserId);
  if (!member) {
    throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
  }
  return { message, conversation, member };
}

async function requireVisibleMessage(tx, id, userId, conversationId, { attachments = false } = {}) {
  const message = await tx.message.findFirst({
    where: { id, ...(conversationId ? { conversationId } : {}), isDeleted: false,
      conversation: { members: { some: { userId } } } },
    include: { attachments },
  });
  if (!message) throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
  const authorized = await tx.$queryRaw`
    SELECT "id" FROM "ConversationMember"
    WHERE "conversationId" = ${message.conversationId} AND "userId" = ${userId}
    FOR KEY SHARE
  `;
  if (!authorized.length) throw new NotFoundError('Message not found', 'MESSAGE_NOT_FOUND');
  return message;
}

export async function createMessage(req, res, next) {
  try {
    const { conversationId, content = '', attachments = [], idempotencyKey, replyTo, forwardedFrom } = req.body;
    const currentUserId = req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: true }
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    const { message, isExisting } = await prisma.$transaction(async (tx) => {
      const active = await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${currentUserId}
        AND "accountStatus" = 'active' FOR KEY SHARE`;
      if (!active.length) throw new ForbiddenError('Account unavailable.', 'SESSION_REVOKED');
      await lockDirectRecipient(tx, conversationId, currentUserId);
      // Serialize creates within a conversation, including the inbox pointer update.
      const threads = await tx.$queryRaw`SELECT "id", "type", "announcementOnly" FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
      if (!threads.length) throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');

      const membership = { userId: currentUserId, conversationId };
      const stillMember = await tx.conversationMember.findUnique({ where: { userId_conversationId: membership } });
      if (!stillMember) throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');

      if (idempotencyKey) {
        const existing = await tx.message.findUnique({
          where: { conversationId_senderId_idempotencyKey: { conversationId, senderId: currentUserId, idempotencyKey } },
          include: messageInclude,
        });
        if (existing) return { message: existing, isExisting: true };
      }

      await denyBlockedDirectPost(tx, threads[0], currentUserId);
      if (!canPostInConversation(threads[0], stillMember.role)) {
        throw new ForbiddenError('Only the owner or an admin can post announcements.', 'ANNOUNCEMENT_POSTING_RESTRICTED');
      }
      if (replyTo) await requireVisibleMessage(tx, replyTo, currentUserId, conversationId);
      if (forwardedFrom) await requireVisibleMessage(tx, forwardedFrom, currentUserId);
      const now = new Date();
      if (!Array.isArray(attachments)) throw new BadRequestError('Attachments must be a list.', 'INVALID_ATTACHMENTS');
      if (!privateMediaEnabled() && attachments.some((item) => item?.draftId)) {
        throw new BadRequestError('Private attachments are not enabled.', 'PRIVATE_UPLOAD_UNAVAILABLE');
      }
      const attachmentRows = privateMediaEnabled()
        ? await claimPrivateDrafts(tx, { attachments, ownerId: currentUserId, conversationId, now, idempotencyKey })
        : attachments.map((a) => ({
          url: a.url,
          publicId: a.publicId || '',
          type: a.type,
          filename: a.filename,
          size: a.size,
          duration: a.duration || null,
          width: a.width || null,
          height: a.height || null,
        }));
      const saved = await tx.message.create({
        data: {
          conversationId,
          senderId: currentUserId,
          content,
          createdAt: now,
          idempotencyKey: idempotencyKey || null,
          replyToId: replyTo || null,
          forwardedFromId: forwardedFrom || null,
          attachments: { create: attachmentRows },
          readBy: { create: { userId: currentUserId, readAt: now } },
          audit: { create: { createdById: currentUserId } },
        },
        include: messageInclude,
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageId: saved.id, updatedAt: now },
      });
      const [receipt] = await advanceReceiptCursor(tx, { conversationId, userId: currentUserId, date: now, read: true });
      if (!receipt) throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
      return { message: saved, isExisting: false };
    }, { isolationLevel: 'ReadCommitted' });

    if (isExisting) return res.status(200).json(createApiResponse(true, { message, isExisting }));

    if (env.WEB_PUSH_REGISTRATION_ENABLED && env.WEB_PUSH_WAKE_QUEUE_ENABLED) {
      void (conversation.type === 'direct' ? queueDirectBrowserWake : queueGroupBrowserWake)(prisma, message).catch(() => {}); // Push never blocks a committed message.
    }
    if (env.PUSH_DEVICE_REGISTRATION_ENABLED && env.PUSH_WAKE_QUEUE_ENABLED) {
      void (conversation.type === 'direct' ? queueDirectWake : queueGroupWake)(prisma, message).catch(() => {}); // Push never blocks a committed message.
    }

    try {
      const io = getIO();
      io.to(`conversation:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_NEW, {
        message,
        conversationId,
      });
    } catch {
      // Socket server may not be initialized in test mode
    }

    if (replyTo) {
      const originalMessage = await prisma.message.findFirst({
        where: { id: replyTo, conversationId, isDeleted: false },
        select: { senderId: true },
      });
      const activeRecipient = originalMessage && originalMessage.senderId !== currentUserId
        && await prisma.conversationMember.findUnique({
          where: { userId_conversationId: { userId: originalMessage.senderId, conversationId } },
          select: { id: true },
        });
      if (activeRecipient) {
        triggerNotification({
          recipientId: originalMessage.senderId,
          actorId: currentUserId,
          type: 'message_reply',
          entityId: message.id,
          entityModel: 'Message',
          content: `replied to your message in "${conversation.type === 'group' ? conversation.name : 'a direct message'}"`,
        }).catch(console.error);
      }
    }

    // Extract mentions @username
    const mentionRegex = /@(\w+)/g;
    const matches = [...content.matchAll(mentionRegex)];
    if (matches.length > 0) {
      const usernames = matches.map((m) => m[1]);
      const mentionedUsers = await prisma.user.findMany({ where: { username: { in: usernames } } });
      
      for (const mentionedUser of mentionedUsers) {
        if (mentionedUser.id !== currentUserId) {
          const isMember = conversation.members.some(m => m.userId === mentionedUser.id);
          if (isMember) {
            triggerNotification({
              recipientId: mentionedUser.id,
              actorId: currentUserId,
              type: 'mention',
              entityId: message.id,
              entityModel: 'Message',
              content: `mentioned you in "${conversation.type === 'group' ? conversation.name : 'a direct message'}"`,
            }).catch(console.error);
          }
        }
      }
    }

    res.status(201).json(createApiResponse(true, { message, isExisting: false }));
  } catch (error) {
    next(error);
  }
}

export async function getMessageHistory(req, res, next) {
  try {
    const { conversationId } = req.params;
    const currentUserId = req.user.id || req.user.id;
    const limit = parseInt(req.query.limit, 10) || 50;
    const cursor = req.query.cursor ? new Date(req.query.cursor) : null;
    const cursorId = req.query.cursorId;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: receiptMembersInclude }
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    const where = { conversationId };
    if (cursor && cursorId) {
      where.OR = [{ createdAt: { lt: cursor } }, { createdAt: cursor, id: { lt: cursorId } }];
    } else if (cursor) {
      where.createdAt = { lt: cursor };
    }

    const rawMessages = await prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: messageInclude
    });

    const hasNextPage = rawMessages.length > limit;
    const itemsDesc = hasNextPage ? rawMessages.slice(0, limit) : rawMessages;
    const nextBoundary = hasNextPage ? itemsDesc.at(-1) : null;
    const nextCursor = nextBoundary?.createdAt.toISOString() ?? null;

    const memberCursors = conversation.members.map((m) => visibleReceiptCursor(m, currentUserId));
    const otherMembers = memberCursors.filter((m) => m.userId !== currentUserId);

    const items = itemsDesc.reverse().map((msgObj) => {
      const msgDate = new Date(msgObj.createdAt);

      if (msgObj.senderId === currentUserId) {
        const isReadByOthers = otherMembers.some((m) => m.lastReadAt && new Date(m.lastReadAt) >= msgDate);
        const isDeliveredToOthers = otherMembers.some((m) => m.lastDeliveredAt && new Date(m.lastDeliveredAt) >= msgDate);

        msgObj.status = isReadByOthers ? 'read' : isDeliveredToOthers ? 'delivered' : 'sent';
      } else {
        msgObj.status = 'delivered';
      }

      return msgObj;
    });

    const unreadCount = await prisma.message.count({
      where: {
        conversationId,
        senderId: { not: currentUserId },
        createdAt: { gt: member.lastReadAt || new Date(0) },
        isDeleted: false,
      }
    });

    res.status(200).json(
      createApiResponse(true, {
        messages: items,
        pagination: {
          limit,
          hasNextPage,
          nextCursor,
          nextCursorId: nextBoundary?.id ?? null,
        },
        unreadCount,
        memberCursors,
      })
    );
  } catch (error) {
    next(error);
  }
}

export async function getMessagesAround(req, res, next) {
  try {
    const { conversationId, messageId } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: receiptMembersInclude }
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    const targetMessage = await prisma.message.findUnique({
      where: { id: messageId },
      include: messageInclude
    });

    if (!targetMessage || targetMessage.conversationId !== conversationId) {
      throw new NotFoundError('Message not found in this conversation', 'MESSAGE_NOT_FOUND');
    }

    // Fetch up to 20 messages older than target
    const olderMessages = await prisma.message.findMany({
      where: {
        conversationId,
        createdAt: { lt: targetMessage.createdAt },
        isDeleted: false
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: messageInclude
    });

    // Fetch up to 20 messages newer than target
    const newerMessages = await prisma.message.findMany({
      where: {
        conversationId,
        createdAt: { gt: targetMessage.createdAt },
        isDeleted: false
      },
      orderBy: { createdAt: 'asc' },
      take: 20,
      include: messageInclude
    });

    // Combine them (older need to be reversed to chronological)
    const combinedDesc = [
      ...newerMessages.reverse(),
      targetMessage,
      ...olderMessages,
    ];

    const memberCursors = conversation.members.map((m) => visibleReceiptCursor(m, currentUserId));
    const otherMembers = memberCursors.filter((m) => m.userId !== currentUserId);

    const items = combinedDesc.reverse().map((msgObj) => {
      const msgDate = new Date(msgObj.createdAt);

      if (msgObj.senderId === currentUserId) {
        const isReadByOthers = otherMembers.some((m) => m.lastReadAt && new Date(m.lastReadAt) >= msgDate);
        const isDeliveredToOthers = otherMembers.some((m) => m.lastDeliveredAt && new Date(m.lastDeliveredAt) >= msgDate);

        msgObj.status = isReadByOthers ? 'read' : isDeliveredToOthers ? 'delivered' : 'sent';
      } else {
        msgObj.status = 'delivered';
      }

      return msgObj;
    });

    const nextCursor = olderMessages.length === 20 ? olderMessages[olderMessages.length - 1].createdAt.toISOString() : null;

    res.status(200).json(createApiResponse(true, { messages: items, nextCursor, targetId: targetMessage.id }));
  } catch (error) {
    next(error);
  }
}

export async function markConversationRead(req, res, next) {
  try {
    const { conversationId } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const result = await markRead(conversationId, currentUserId);
    if (!result) {
      throw new NotFoundError('Conversation not found or user not a member', 'CONVERSATION_NOT_FOUND');
    }

    res.status(200).json(
      createApiResponse(true, {
        conversationId,
        lastReadAt: result.lastReadAt,
        unreadCount: result.unreadCount,
      })
    );
  } catch (error) {
    next(error);
  }
}

export async function editMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;
    const { content } = req.body;

    if (!content || !content.trim()) {
      throw new BadRequestError('Message content cannot be empty', 'EMPTY_CONTENT');
    }

    if (content.length > 2000) {
      throw new BadRequestError('Message content cannot exceed 2000 characters', 'CONTENT_TOO_LONG');
    }

    const { message, conversation } = await verifyMessageAccess(id, currentUserId);

    if (message.senderId !== currentUserId) {
      throw new ForbiddenError('Only the message sender can edit this message', 'PERMISSION_DENIED');
    }

    if (message.isDeleted) {
      throw new ForbiddenError('Cannot edit a deleted message', 'MESSAGE_DELETED');
    }

    const previousContent = message.content;
    const now = new Date();

    const updatedMessage = await prisma.message.update({
      where: { id },
      data: {
        content: content.trim(),
        isEdited: true,
        audit: {
          upsert: {
            create: {
              editedAt: now,
              editedById: currentUserId
            },
            update: {
              editedAt: now,
              editedById: currentUserId
            }
          }
        }
      },
      include: messageInclude
    });

    try {
      const io = getIO();
      io.to(`conversation:${conversation.id}`).emit(SOCKET_EVENTS.MESSAGE_EDITED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        content: updatedMessage.content,
        isEdited: updatedMessage.isEdited,
        editedAt: updatedMessage.audit?.editedAt || now,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(
      createApiResponse(true, { message: updatedMessage, previousContent })
    );
  } catch (error) {
    next(error);
  }
}

export async function deleteMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const { message, conversation } = await verifyMessageAccess(id, currentUserId);

    const isSender = message.senderId === currentUserId;
    const isOwner = conversation.members.find((m) => m.userId === currentUserId)?.role === 'owner';

    if (!isSender && !isOwner) {
      throw new ForbiddenError('Only the message sender or group owner can delete this message', 'PERMISSION_DENIED');
    }

    // Delete attachments from DB
    const updatedMessage = await prisma.$transaction(async (tx) => {
      await deleteMessageAttachments(tx, id);
      return tx.message.update({
        where: { id },
        data: {
          isDeleted: true,
          content: '[This message was deleted]',
          audit: {
            upsert: {
              create: {
                deletedAt: new Date(),
                deletedById: currentUserId,
                deletionScope: 'self'
              },
              update: {
                deletedAt: new Date(),
                deletedById: currentUserId,
                deletionScope: 'self'
              }
            }
          }
        },
        include: messageInclude
      });
    });

    try {
      const io = getIO();
      io.to(`conversation:${updatedMessage.conversationId}`).emit(SOCKET_EVENTS.MESSAGE_DELETED, {
        messageId: updatedMessage.id,
        conversationId: updatedMessage.conversationId,
        deletionScope: 'self',
        deletedBy: currentUserId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(
      createApiResponse(true, { message: updatedMessage, info: 'Message deleted successfully' })
    );
  } catch (error) {
    next(error);
  }
}

export async function deleteMessageForEveryone(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const { message, member } = await verifyMessageAccess(id, currentUserId);

    const isSender = message.senderId === currentUserId;
    const isOwner = member.role === 'owner';
    const isAdmin = member.role === 'admin';

    if (!isSender && !isOwner && !isAdmin) {
      throw new ForbiddenError('Only the sender, group owner, or admin can delete this message for everyone', 'PERMISSION_DENIED');
    }

    const messageAge = Date.now() - new Date(message.createdAt).getTime();
    if (messageAge > DELETE_FOR_EVERYONE_WINDOW_MS) {
      throw new ForbiddenError('Messages can only be deleted for everyone within 2 minutes of sending', 'DELETE_WINDOW_EXPIRED');
    }

    if (message.audit?.deletionScope === 'everyone') {
      throw new BadRequestError('Message already deleted for everyone', 'ALREADY_DELETED');
    }

    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.publicId) {
          deleteResource(attachment.publicId, attachment.type === 'document' ? 'raw' : (attachment.type === 'audio' || attachment.type === 'video' ? 'video' : 'image')).catch(() => {});
        }
      }
    }

    const updatedMessage = await prisma.$transaction(async (tx) => {
      await deleteMessageAttachments(tx, id);
      return tx.message.update({
        where: { id },
        data: {
          isDeleted: true,
          content: '[This message was deleted]',
          audit: {
            upsert: {
              create: {
                deletedAt: new Date(),
                deletedById: currentUserId,
                deletionScope: 'everyone'
              },
              update: {
                deletedAt: new Date(),
                deletedById: currentUserId,
                deletionScope: 'everyone'
              }
            }
          }
        },
        include: messageInclude
      });
    });

    try {
      const io = getIO();
      io.to(`conversation:${updatedMessage.conversationId}`).emit(SOCKET_EVENTS.MESSAGE_DELETED, {
        messageId: updatedMessage.id,
        conversationId: updatedMessage.conversationId,
        deletionScope: 'everyone',
        deletedBy: currentUserId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(
      createApiResponse(true, { message: updatedMessage, info: 'Message deleted for everyone' })
    );
  } catch (error) {
    next(error);
  }
}

export async function pinMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const { message, conversation, member } = await verifyMessageAccess(id, currentUserId);

    if (conversation.type === 'group' || conversation.type === 'channel') {
      if (member.role !== 'owner' && member.role !== 'admin') {
        throw new ForbiddenError('Only owners and admins can pin messages', 'PERMISSION_DENIED');
      }
    }

    if (message.isDeleted) {
      throw new ForbiddenError('Cannot pin a deleted message', 'MESSAGE_DELETED');
    }

    if (message.isPinned) {
      throw new BadRequestError('Message is already pinned', 'ALREADY_PINNED');
    }

    const updatedMessage = await prisma.message.update({
      where: { id },
      data: {
        isPinned: true,
        pinnedAt: new Date(),
        pinnedById: currentUserId
      },
      include: messageInclude
    });

    try {
      const io = getIO();
      io.to(`conversation:${conversation.id}`).emit(SOCKET_EVENTS.MESSAGE_PINNED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        pinnedBy: currentUserId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Message pinned' }));
  } catch (error) {
    next(error);
  }
}

export async function unpinMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const { message, conversation, member } = await verifyMessageAccess(id, currentUserId);

    const isPinner = message.pinnedById === currentUserId;
    const isOwner = member.role === 'owner';
    const isAdmin = member.role === 'admin';

    if (!isPinner && !isOwner && !isAdmin) {
      throw new ForbiddenError('Only the pinner, owner, or admin can unpin this message', 'PERMISSION_DENIED');
    }

    if (!message.isPinned) {
      throw new BadRequestError('Message is not pinned', 'NOT_PINNED');
    }

    const updatedMessage = await prisma.message.update({
      where: { id },
      data: {
        isPinned: false,
        pinnedAt: null,
        pinnedById: null
      },
      include: messageInclude
    });

    try {
      const io = getIO();
      io.to(`conversation:${conversation.id}`).emit(SOCKET_EVENTS.MESSAGE_UNPINNED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        unpinnedBy: currentUserId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Message unpinned' }));
  } catch (error) {
    next(error);
  }
}

export async function addReaction(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;
    const { emoji } = req.body;

    if (!emoji || typeof emoji !== 'string' || emoji.length > 2) {
      throw new BadRequestError('Valid emoji is required', 'INVALID_EMOJI');
    }

    const { message, conversation } = await verifyMessageAccess(id, currentUserId);

    if (message.isDeleted) {
      throw new ForbiddenError('Cannot react to a deleted message', 'MESSAGE_DELETED');
    }

    const existingReaction = await prisma.reaction.findUnique({
      where: {
        messageId_userId_emoji: {
          messageId: id,
          userId: currentUserId,
          emoji
        }
      }
    });

    if (existingReaction) {
      await prisma.reaction.delete({ where: { id: existingReaction.id } });
    } else {
      await prisma.reaction.create({
        data: {
          messageId: id,
          userId: currentUserId,
          emoji
        }
      });
    }

    const updatedMessage = await prisma.message.findUnique({
      where: { id },
      include: messageInclude
    });

    try {
      const io = getIO();
      io.to(`conversation:${conversation.id}`).emit(
        existingReaction ? SOCKET_EVENTS.MESSAGE_REACTION_REMOVED : SOCKET_EVENTS.MESSAGE_REACTION_ADDED,
        {
          messageId: updatedMessage.id,
          conversationId: conversation.id,
          emoji,
          userId: currentUserId,
          action: existingReaction ? 'removed' : 'added',
        }
      );
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    if (!existingReaction && updatedMessage.senderId !== currentUserId) {
      triggerNotification({
        recipientId: updatedMessage.senderId,
        actorId: currentUserId,
        type: 'message_reaction',
        entityId: updatedMessage.id,
        entityModel: 'Message',
        content: `reacted ${emoji} to your message`,
      }).catch(console.error);
    }

    res.status(200).json(createApiResponse(true, { message: updatedMessage, action: existingReaction ? 'removed' : 'added' }));
  } catch (error) {
    next(error);
  }
}

export async function removeReaction(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;
    const { emoji } = req.body;

    if (!emoji || typeof emoji !== 'string') {
      throw new BadRequestError('Emoji is required', 'INVALID_EMOJI');
    }

    const { conversation } = await verifyMessageAccess(id, currentUserId);

    const existingReaction = await prisma.reaction.findUnique({
      where: {
        messageId_userId_emoji: {
          messageId: id,
          userId: currentUserId,
          emoji
        }
      }
    });

    if (!existingReaction) {
      throw new BadRequestError('No such reaction found', 'REACTION_NOT_FOUND');
    }

    await prisma.reaction.delete({ where: { id: existingReaction.id } });

    const updatedMessage = await prisma.message.findUnique({
      where: { id },
      include: messageInclude
    });

    try {
      const io = getIO();
      io.to(`conversation:${conversation.id}`).emit(SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        emoji,
        userId: currentUserId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Reaction removed' }));
  } catch (error) {
    next(error);
  }
}

// POST /api/v1/messages/:id/forward — Forward Message
export async function forwardMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;
    const { conversationId, idempotencyKey, expectedContent } = req.body;

    if (!conversationId) {
      throw new BadRequestError('Conversation ID is required', 'CONVERSATION_ID_REQUIRED');
    }

    const { message: forwardedMessage, isExisting, direct } = await prisma.$transaction(async (tx) => {
      const active = await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${currentUserId}
        AND "accountStatus" = 'active' FOR KEY SHARE`;
      if (!active.length) throw new ForbiddenError('Account unavailable.', 'SESSION_REVOKED');
      await lockDirectRecipient(tx, conversationId, currentUserId);
      const rooms = await tx.$queryRaw`SELECT "id", "type", "announcementOnly" FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
      if (!rooms.length) throw new NotFoundError('Target conversation not found', 'CONVERSATION_NOT_FOUND');
      const member = await tx.conversationMember.findUnique({
        where: { userId_conversationId: { userId: currentUserId, conversationId } },
      });
      if (!member) throw new ForbiddenError('You are not a member of the target conversation', 'NOT_A_MEMBER');

      if (idempotencyKey) {
        const existing = await tx.message.findUnique({
          where: { conversationId_senderId_idempotencyKey: { conversationId, senderId: currentUserId, idempotencyKey } },
          include: messageInclude,
        });
        if (existing) {
          if (existing.forwardedFromId !== id) {
            throw new AppError('This forwarding key already belongs to another message.', 409, 'FORWARD_KEY_CONFLICT');
          }
          return { message: existing, isExisting: true, direct: rooms[0].type === 'direct' };
        }
      }
      await denyBlockedDirectPost(tx, rooms[0], currentUserId);
      if (!canPostInConversation(rooms[0], member.role)) {
        throw new ForbiddenError('Only the owner or an admin can post announcements.', 'ANNOUNCEMENT_POSTING_RESTRICTED');
      }
      const sourceMessage = await requireVisibleMessage(tx, id, currentUserId, undefined, { attachments: true });
      // Native text-only forwarding confirms the exact visible text. Do not silently
      // forward newly edited text or copy any attachment into another conversation.
      if (expectedContent !== undefined && (sourceMessage.attachments.length || sourceMessage.content !== expectedContent)) {
        throw new AppError('The source message changed or includes an attachment.', 409, 'FORWARD_SOURCE_CHANGED');
      }
      if (sourceMessage.attachments.some(isPrivateAttachment)) {
        throw new BadRequestError('Forwarding private attachments is not supported.', 'PRIVATE_FORWARD_UNAVAILABLE');
      }
      const now = new Date();
      const saved = await tx.message.create({
        data: {
          conversationId,
          senderId: currentUserId,
          content: sourceMessage.content || '',
          forwardedFromId: sourceMessage.id,
          idempotencyKey: idempotencyKey || null,
          attachments: { create: sourceMessage.attachments.map(({ url, publicId, type, filename, size, duration, width, height }) => ({
            url, publicId, type, filename, size, duration, width, height,
          })) },
          readBy: { create: { userId: currentUserId, readAt: now } },
          audit: { create: { createdById: currentUserId } },
        },
        include: messageInclude,
      });
      await tx.conversation.update({
        where: { id: conversationId }, data: { lastMessageId: saved.id, updatedAt: now },
      });
      const [receipt] = await advanceReceiptCursor(tx, { conversationId, userId: currentUserId, date: now, read: true });
      if (!receipt) throw new ForbiddenError('You are not a member of the target conversation', 'NOT_A_MEMBER');
      return { message: saved, isExisting: false, direct: rooms[0].type === "direct" };
    });

    if (isExisting) return res.status(200).json(createApiResponse(true, { message: forwardedMessage, isExisting }));
    if (env.WEB_PUSH_REGISTRATION_ENABLED && env.WEB_PUSH_WAKE_QUEUE_ENABLED) {
      void (direct ? queueDirectBrowserWake : queueGroupBrowserWake)(prisma, forwardedMessage).catch(() => {});
    }
    if (env.PUSH_DEVICE_REGISTRATION_ENABLED && env.PUSH_WAKE_QUEUE_ENABLED) {
      void (direct ? queueDirectWake : queueGroupWake)(prisma, forwardedMessage).catch(() => {});
    }
    try {
      const io = getIO();
      io.to(`conversation:${conversationId}`).emit(SOCKET_EVENTS.MESSAGE_NEW, {
        message: forwardedMessage,
        conversationId,
      });
    } catch {
      // Ignore if socket IO server is not booted in test mode
    }

    res.status(201).json(createApiResponse(true, { message: forwardedMessage }));
  } catch (error) {
    next(error);
  }
}