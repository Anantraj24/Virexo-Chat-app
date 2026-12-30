import prisma from '../config/prisma.js';
import { createApiResponse } from '@virexo/shared';
import { BadRequestError } from '../utils/errors.js';

import { formatPublicProfile, publicProfileSelect } from '../services/publicProfile.js';
import { visibleReceiptCursor } from '../services/receiptVisibility.js';

// GET /api/v1/search/messages
export async function searchMessages(req, res, next) {
  try {
    const {
      q,
      conversationId,
      senderId,
      startDate,
      endDate,
      attachmentType,
      cursor,
      cursorId,
      limit = 20,
    } = req.query;

    if (!q) {
      throw new BadRequestError('Search query (q) is required');
    }

    const maxLimit = Math.min(parseInt(limit, 10) || 20, 50);
    const currentUserId = req.user.id || req.user.id;

    // Build query
    const where = {
      content: { contains: q, mode: 'insensitive' },
      isDeleted: false,
    };

    if (conversationId) {
      // Must also be a member of this conversation
      where.conversationId = conversationId;
      where.conversation = {
        members: {
          some: { userId: currentUserId }
        }
      };
    } else {
      // Must be a member of the conversation the message is in
      where.conversation = {
        members: {
          some: { userId: currentUserId }
        }
      };
    }

    if (senderId) where.senderId = senderId;
    
    if (attachmentType) {
      where.attachments = {
        some: { type: attachmentType }
      };
    }

    if (startDate || endDate) {
      where.createdAt = {};
      if (startDate) where.createdAt.gte = new Date(startDate);
      if (endDate) where.createdAt.lte = new Date(endDate);
    }

    if (cursor) {
      const timestamp = new Date(cursor);
      where.AND = [cursorId
        ? { OR: [{ createdAt: { lt: timestamp } }, { createdAt: timestamp, id: { lt: cursorId } }] }
        : { createdAt: { lt: timestamp } }];
    }

    const rows = await prisma.message.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: maxLimit + 1,
      include: {
        sender: {
          select: { id: true, username: true, displayName: true, avatarUrl: true, role: true }
        },
        conversation: {
          select: { id: true, name: true, type: true }
        }
      }
    });

    const messages = rows.slice(0, maxLimit);
    const boundary = rows.length > maxLimit ? messages.at(-1) : null;
    const nextCursor = boundary?.createdAt.toISOString() ?? null;
    const nextCursorId = boundary?.id ?? null;

    res.status(200).json(createApiResponse(true, { messages, nextCursor, nextCursorId }));
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/search/users
export async function searchUsers(req, res, next) {
  try {
    const { q, limit = 20 } = req.query;

    if (!q) {
      throw new BadRequestError('Search query (q) is required');
    }

    const maxLimit = Math.min(parseInt(limit, 10) || 20, 50);

    const users = await prisma.user.findMany({
      where: {
        accountStatus: { not: 'closed' },
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } }
        ]
      },
      take: maxLimit,
      select: publicProfileSelect
    });

    const sanitizedUsers = users.map(formatPublicProfile);

    res.status(200).json(createApiResponse(true, { users: sanitizedUsers }));
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/search/conversations
export async function searchConversations(req, res, next) {
  try {
    const { q, limit = 20 } = req.query;
    const currentUserId = req.user.id || req.user.id;

    if (!q) {
      throw new BadRequestError('Search query (q) is required');
    }

    const maxLimit = Math.min(parseInt(limit, 10) || 20, 50);

    const conversations = await prisma.conversation.findMany({
      where: {
        members: {
          some: { userId: currentUserId }
        },
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } }
        ]
      },
      take: maxLimit,
      include: {
        members: {
          include: {
            user: {
              select: { id: true, username: true, displayName: true, avatarUrl: true, role: true, privacySettings: true }
            }
          }
        }
      }
    });

    const visible = conversations.map(conversation => ({
      ...conversation,
      members: conversation.members.map(member => {
        const { id, username, displayName, avatarUrl, role } = member.user;
        return { ...member, ...visibleReceiptCursor(member, currentUserId), user: { id, username, displayName, avatarUrl, role } };
      }),
    }));
    res.status(200).json(createApiResponse(true, { conversations: visible }));
  } catch (error) {
    next(error);
  }
}
