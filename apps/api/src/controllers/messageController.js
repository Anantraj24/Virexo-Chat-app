import prisma from '../config/prisma.js';
import { NotFoundError, ForbiddenError, BadRequestError } from '../utils/errors.js';
import { createApiResponse, SOCKET_EVENTS } from '@virexo/shared';
import { markRead } from '../services/receiptService.js';
import { getIO } from '../socket/socketServer.js';
import { deleteResource } from '../services/cloudinary.js';
import { isProtectedAsset, resolveAttachmentTickets } from '../services/attachmentTickets.js';
import { triggerNotification } from './notificationController.js';

const DELETE_FOR_EVERYONE_WINDOW_MS = 2 * 60 * 1000;
function pageCursor(message) {
  return `${message.createdAt.toISOString()}|${message.id}`;
}
function timeBoundary(raw, direction = 'lt') {
  const [time, id] = raw.split('|');
  const createdAt = new Date(time);
  return id
    ? { OR: [{ createdAt: { [direction]: createdAt } }, { createdAt, id: { [direction]: id } }] }
    : { createdAt: { [direction]: createdAt } };
}
function canShareReadReceipt(user) {
  try { return (typeof user?.privacySettings === 'string' ? JSON.parse(user.privacySettings) : user?.privacySettings)?.readReceipts !== 'nobody'; }
  catch { return true; }
}
function historyMember({ user, ...member }, currentUserId) {
  if (member.userId === currentUserId || canShareReadReceipt(user)) return member;
  return { ...member, lastReadAt: null };
}


const messageInclude = {
  sender: {
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      status: true,
      role: true
    }
  },
  attachments: true,
  reactions: true,
  readBy: true,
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

async function publishMessageEvent(conversationId, event, payload) {
  try {
    const io = getIO();
    const members = await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true } });
    if (members.length) io.to(members.map(({ userId }) => `user:${userId}`)).emit(event, payload);
  } catch { /* Persisted history remains the source of truth if delivery is unavailable. */ }
}

async function persistMessage(conversationId, senderId, messageData) {
  return prisma.$transaction(async (tx) => {
    // Updating the conversation first serializes last-message changes per conversation.
    await tx.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    const member = await tx.conversationMember.findUnique({
      where: { userId_conversationId: { userId: senderId, conversationId } },
    });
    if (!member) throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    if (messageData.idempotencyKey) {
      const existing = await tx.message.findUnique({ where: { idempotencyKey: messageData.idempotencyKey }, include: messageInclude });
      if (existing) {
        if (existing.senderId !== senderId || existing.conversationId !== conversationId) {
          throw new BadRequestError('Use a new key for this message', 'IDEMPOTENCY_KEY_CONFLICT');
        }
        return { message: existing, isExisting: true };
      }
    }
    if (messageData.replyToId) {
      const reply = await tx.message.findFirst({
        where: { id: messageData.replyToId, conversationId, isDeleted: false },
        select: { id: true },
      });
      if (!reply) throw new BadRequestError('Reply target is not available in this conversation', 'INVALID_REPLY');
    }
    const now = new Date();
    const message = await tx.message.create({
      data: {
        ...messageData,
        conversationId, senderId, createdAt: now,
        readBy: { create: { userId: senderId, readAt: now } },
        audit: { create: { createdById: senderId } },
      },
      include: messageInclude,
    });
    await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageId: message.id, updatedAt: now } });
    await tx.conversationMember.updateMany({
      where: { conversationId, userId: senderId, lastReadAt: { lt: now } },
      data: { lastReadAt: now },
    });
    return { message, isExisting: false };
  });
}

export async function createMessage(req, res, next) {
  try {
    const { conversationId, content = '', attachments = [], idempotencyKey, replyTo } = req.body;
    const currentUserId = req.user.id;
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, include: { members: true } });
    if (!conversation) throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    if (!conversation.members.some((m) => m.userId === currentUserId)) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }
    if (idempotencyKey) {
      const message = await prisma.message.findUnique({ where: { idempotencyKey }, include: messageInclude });
      if (message?.senderId === currentUserId && message.conversationId === conversationId) {
        return res.status(200).json(createApiResponse(true, { message, isExisting: true }));
      }
    }
    const verified = resolveAttachmentTickets(attachments, currentUserId, conversationId);
    const { message, isExisting } = await persistMessage(conversationId, currentUserId, {
      content, idempotencyKey: idempotencyKey || null, replyToId: replyTo || null,
      attachments: { create: verified },
    });
    if (!isExisting) {
      await publishMessageEvent(conversationId, SOCKET_EVENTS.MESSAGE_NEW, { message, conversationId });
      notifyMessage(conversation, message).catch(() => {});
    }
    res.status(isExisting ? 200 : 201).json(createApiResponse(true, { message, isExisting }));
  } catch (error) { next(error); }
}

async function notifyMessage(conversation, message) {
  const { senderId, id, content, replyToId } = message;
  const label = conversation.type === 'group' ? conversation.name : 'a direct message';
  const recipients = new Map();
  if (replyToId) {
    const source = await prisma.message.findUnique({ where: { id: replyToId }, select: { senderId: true } });
    if (source) recipients.set(source.senderId, { type: 'message_reply', text: 'replied to your message' });
  }
  const usernames = [...new Set([...content.matchAll(/@(\w+)/g)].map((item) => item[1]))];
  if (usernames.length) {
    const mentioned = await prisma.user.findMany({ where: { username: { in: usernames } }, select: { id: true } });
    mentioned.forEach((user) => { if (!recipients.has(user.id)) recipients.set(user.id, { type: 'mention', text: 'mentioned you' }); });
  }
  const memberIds = new Set(conversation.members.map((m) => m.userId));
  await Promise.allSettled([...recipients].filter(([uid]) => uid !== senderId && memberIds.has(uid)).map(([recipientId, event]) =>
    triggerNotification({ recipientId, actorId: senderId, type: event.type, entityId: id, entityModel: 'Message', content: `${event.text} in "${label}"` }),
  ));
}

export async function getMessageHistory(req, res, next) {
  try {
    const { conversationId } = req.params;
    const currentUserId = req.user.id;
    const limit = parseInt(req.query.limit, 10) || 50;
    const cursor = req.query.cursor || null;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: { include: { user: { select: { privacySettings: true } } } } }
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    const where = { conversationId, ...(cursor ? timeBoundary(cursor) : {}) };

    const rawMessages = await prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: messageInclude
    });

    const hasNextPage = rawMessages.length > limit;
    const itemsDesc = hasNextPage ? rawMessages.slice(0, limit) : rawMessages;
    const nextCursor = hasNextPage ? pageCursor(itemsDesc.at(-1)) : null;

    const otherMembers = conversation.members.filter((m) => m.userId !== currentUserId).map((m) => historyMember(m, currentUserId));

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
        },
        unreadCount,
        memberCursors: conversation.members.map((m) => historyMember(m, currentUserId)),
      })
    );
  } catch (error) {
    next(error);
  }
}

export async function getMessagesAround(req, res, next) {
  try {
    const { conversationId, messageId } = req.params;
    const currentUserId = req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: { include: { user: { select: { privacySettings: true } } } } }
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
        ...timeBoundary(pageCursor(targetMessage)),
        isDeleted: false
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
      include: messageInclude
    });

    // Fetch up to 20 messages newer than target
    const newerMessages = await prisma.message.findMany({
      where: {
        conversationId,
        ...timeBoundary(pageCursor(targetMessage), 'gt'),
        isDeleted: false
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 20,
      include: messageInclude
    });

    // Combine them (older need to be reversed to chronological)
    const combinedDesc = [
      ...newerMessages.reverse(),
      targetMessage,
      ...olderMessages,
    ];

    const otherMembers = conversation.members.filter((m) => m.userId !== currentUserId).map((m) => historyMember(m, currentUserId));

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

    const nextCursor = olderMessages.length === 20 ? pageCursor(olderMessages.at(-1)) : null;

    res.status(200).json(createApiResponse(true, { messages: items, nextCursor, targetId: targetMessage.id }));
  } catch (error) {
    next(error);
  }
}

export async function markConversationRead(req, res, next) {
  try {
    const { conversationId } = req.params;
    const currentUserId = req.user.id;

    const result = await markRead(conversationId, currentUserId, req.body?.messageId);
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
    const currentUserId = req.user.id;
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

    await publishMessageEvent(conversation.id, SOCKET_EVENTS.MESSAGE_EDITED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        content: updatedMessage.content,
        isEdited: updatedMessage.isEdited,
        editedAt: updatedMessage.audit?.editedAt || now,
    });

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
    const currentUserId = req.user.id;

    const { message, conversation } = await verifyMessageAccess(id, currentUserId);

    const isSender = message.senderId === currentUserId;
    const isOwner = conversation.members.find((m) => m.userId === currentUserId)?.role === 'owner';

    if (!isSender && !isOwner) {
      throw new ForbiddenError('Only the message sender or group owner can delete this message', 'PERMISSION_DENIED');
    }

    // Delete attachments from DB
    await prisma.attachment.deleteMany({ where: { messageId: id } });

    const updatedMessage = await prisma.message.update({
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

    await publishMessageEvent(updatedMessage.conversationId, SOCKET_EVENTS.MESSAGE_DELETED, {
        messageId: updatedMessage.id,
        conversationId: updatedMessage.conversationId,
        deletionScope: 'everyone',
        deletedBy: currentUserId,
    });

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
    const currentUserId = req.user.id;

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

    if (message.isDeleted) {
      throw new BadRequestError('Message already deleted for everyone', 'ALREADY_DELETED');
    }

    if (message.attachments && message.attachments.length > 0) {
      for (const attachment of message.attachments) {
        if (attachment.publicId && !isProtectedAsset(attachment.url)) {
          deleteResource(attachment.publicId, attachment.type === 'document' ? 'raw' : (attachment.type === 'audio' || attachment.type === 'video' ? 'video' : 'image')).catch(() => {});
        }
      }
    }

    await prisma.attachment.deleteMany({ where: { messageId: id } });

    const updatedMessage = await prisma.message.update({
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

    await publishMessageEvent(updatedMessage.conversationId, SOCKET_EVENTS.MESSAGE_DELETED, {
        messageId: updatedMessage.id,
        conversationId: updatedMessage.conversationId,
        deletionScope: 'everyone',
        deletedBy: currentUserId,
    });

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
    const currentUserId = req.user.id;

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

    await publishMessageEvent(conversation.id, SOCKET_EVENTS.MESSAGE_PINNED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        pinnedBy: currentUserId,
    });

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Message pinned' }));
  } catch (error) {
    next(error);
  }
}

export async function unpinMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;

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

    await publishMessageEvent(conversation.id, SOCKET_EVENTS.MESSAGE_UNPINNED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        unpinnedBy: currentUserId,
    });

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Message unpinned' }));
  } catch (error) {
    next(error);
  }
}

export async function addReaction(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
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

    await publishMessageEvent(conversation.id,
      existingReaction ? SOCKET_EVENTS.MESSAGE_REACTION_REMOVED : SOCKET_EVENTS.MESSAGE_REACTION_ADDED,
      { messageId: updatedMessage.id, conversationId: conversation.id, emoji, userId: currentUserId },
    );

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
    const currentUserId = req.user.id;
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

    await publishMessageEvent(conversation.id, SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, {
        messageId: updatedMessage.id,
        conversationId: conversation.id,
        emoji,
        userId: currentUserId,
    });

    res.status(200).json(createApiResponse(true, { message: updatedMessage, info: 'Reaction removed' }));
  } catch (error) {
    next(error);
  }
}

// POST /api/v1/messages/:id/forward — Forward Message
export async function forwardMessage(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id;
    const { conversationId } = req.body;

    if (!conversationId) {
      throw new BadRequestError('Conversation ID is required', 'CONVERSATION_ID_REQUIRED');
    }

    const { message: sourceMessage } = await verifyMessageAccess(id, currentUserId);

    if (sourceMessage.isDeleted) {
      throw new ForbiddenError('Cannot forward a deleted message', 'MESSAGE_DELETED');
    }

    const targetConversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { members: true }
    });

    if (!targetConversation) {
      throw new NotFoundError('Target conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const targetMember = targetConversation.members.find((m) => m.userId === currentUserId);
    if (!targetMember) {
      throw new ForbiddenError('You are not a member of the target conversation', 'NOT_A_MEMBER');
    }

    const { message: forwardedMessage } = await persistMessage(conversationId, currentUserId, {
      content: sourceMessage.content || '',
      forwardedFromId: sourceMessage.id,
      attachments: { create: sourceMessage.attachments.map(({ url, publicId, type, filename, size, duration, width, height }) =>
        ({ url, publicId, type, filename, size, duration, width, height })) },
    });
    await publishMessageEvent(conversationId, SOCKET_EVENTS.MESSAGE_NEW, { message: forwardedMessage, conversationId });

    res.status(201).json(createApiResponse(true, { message: forwardedMessage }));
  } catch (error) {
    next(error);
  }
}