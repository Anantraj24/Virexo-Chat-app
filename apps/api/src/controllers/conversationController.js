import { lockActiveAccounts } from '../services/activeAccountLocks.js';
import { Prisma } from '@prisma/client';
import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError, ForbiddenError } from '../utils/errors.js';
import { createApiResponse, mayRemoveGroupMember, SOCKET_EVENTS } from '@virexo/shared';
import { triggerNotification } from './notificationController.js';
import { getIO } from '../socket/socketServer.js';
import { env } from '../config/env.js';
import { presenceManager } from '../socket/presenceManager.js';
import { visibleReceiptCursor } from '../services/receiptVisibility.js';
import { readDistributedPresence } from '../socket/distributedPresence.js';
import { hasDirectBlock } from '../services/directContactBlocks.js';
import { presencePrivacy } from '../services/publicProfile.js';

// Helper: Generate a unique string for a direct conversation between two users
function generateDirectKey(userId1, userId2) {
  return [userId1, userId2].sort().join('_');
}

// Helper: Standard include for conversation queries
const conversationInclude = {
  members: {
    include: {
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          avatarUrl: true,
          bio: true,
          role: true,
          privacySettings: true
        }
      }
    }
  }
};

function serializeConversation(conversation, viewerId) {
  return {
    ...conversation,
    members: conversation.members.map((member) => {
      const publicUser = { ...member.user };
      delete publicUser.privacySettings;
      return { ...member, ...visibleReceiptCursor(member, viewerId), user: publicUser };
    }),
  };
}

// POST /api/v1/conversations/direct — Create or Retrieve Direct DM Conversation
export async function createOrGetDirect(req, res, next) {
  try {
    const { recipientId } = req.body;
    const currentUserId = req.user.id || req.user.id;

    if (recipientId === currentUserId) {
      throw new BadRequestError('Cannot start a direct message with yourself', 'INVALID_RECIPIENT');
    }

    const directKey = generateDirectKey(currentUserId, recipientId);
    const { conversation, isExisting } = await prisma.$transaction(async (tx) => {
      // Serialize reciprocal and repeated requests in a consistent order, while allowing
      // foreign-key readers to proceed. Privacy changes lock the same recipient row.
      const users = await tx.$queryRaw`
        SELECT "id", "privacySettings", "accountStatus" FROM "User"
        WHERE "id" IN (${currentUserId}, ${recipientId})
        ORDER BY "id" FOR NO KEY UPDATE
      `;
      const recipient = users.find(user => user.id === recipientId);
      const sender = users.find(user => user.id === currentUserId);
      if (!sender || sender.accountStatus !== 'active') throw new ForbiddenError('Account unavailable.', 'ACCOUNT_SUSPENDED');
      if (!recipient) throw new NotFoundError('Recipient user not found', 'USER_NOT_FOUND');

      const existing = await tx.conversation.findUnique({ where: { directKey }, include: conversationInclude });
      if (existing) {
        if (existing.type !== 'direct' || existing.members.length !== 2 ||
            !existing.members.some(member => member.userId === currentUserId) ||
            !existing.members.some(member => member.userId === recipientId)) {
          throw new ForbiddenError('Conversation unavailable.', 'NOT_A_MEMBER');
        }
        return { conversation: existing, isExisting: true };
      }

      const deny = () => new ForbiddenError('This account does not accept new direct chats from you.', 'DIRECT_MESSAGE_RESTRICTED');
      if (recipient.accountStatus !== 'active' || await hasDirectBlock(tx, currentUserId, recipientId)) throw deny();
      let settings = recipient.privacySettings;
      if (typeof settings === 'string') {
        try { settings = JSON.parse(settings); } catch { throw deny(); }
      }
      if (settings != null && (typeof settings !== 'object' || Array.isArray(settings))) throw deny();
      const preference = settings?.allowDirectMessages ?? 'everyone';
      if (preference === 'friends') {
        // The legacy preference means shared community channels, not an invented
        // friendship relation or a group created by an arbitrary sender.
        const shared = await tx.$queryRaw`
          SELECT channel.id
          FROM "Conversation" channel
          JOIN "ConversationMember" a ON a."conversationId" = channel.id AND a."userId" = ${currentUserId}
          JOIN "ConversationMember" b ON b."conversationId" = channel.id AND b."userId" = ${recipientId}
          JOIN "CommunitySpaceMember" ca ON ca."communityId" = channel."communityId" AND ca."userId" = ${currentUserId}
          JOIN "CommunitySpaceMember" cb ON cb."communityId" = channel."communityId" AND cb."userId" = ${recipientId}
          WHERE NOT EXISTS (
            SELECT 1 FROM "CommunityBan" ban WHERE ban."communityId" = channel."communityId"
              AND ban."userId" IN (${currentUserId}, ${recipientId})
          )
          ORDER BY channel.id LIMIT 1 FOR KEY SHARE OF a, b, ca, cb
        `;
        if (!shared.length) throw deny();
      } else if (preference !== 'everyone') {
        throw deny();
      }

      const created = await tx.conversation.create({
        data: {
          type: 'direct', directKey, isPrivate: true,
          members: { create: [{ userId: currentUserId, role: 'member' }, { userId: recipientId, role: 'member' }] },
        },
        include: conversationInclude,
      });
      return { conversation: created, isExisting: false };
    }, { isolationLevel: 'ReadCommitted' });
    res.status(isExisting ? 200 : 201).json(
      createApiResponse(true, { conversation: serializeConversation(conversation, currentUserId), isExisting }),
    );
  } catch (error) {
    next(error);
  }
}

// POST /api/v1/conversations/group — Create Group Conversation
export async function createGroup(req, res, next) {
  try {
    const { name, description = '', memberIds = [] } = req.body;
    const currentUserId = req.user.id || req.user.id;

    // Deduplicate & exclude current user
    const uniqueMemberIds = [
      ...new Set(memberIds.map((id) => id.toString())),
    ].filter((id) => id !== currentUserId);

    const conversation = await prisma.$transaction(async tx => {
      // Check participants under account locks to prevent creation racing closure.
      const ids = [currentUserId, ...uniqueMemberIds];
      const active = await tx.$queryRaw`SELECT id FROM "User"
        WHERE id IN (${Prisma.join(ids)}) AND "accountStatus" = 'active' ORDER BY id FOR KEY SHARE`;
      if (!active.some(row => row.id === currentUserId)) {
        throw new ForbiddenError('Account unavailable.', 'SESSION_REVOKED');
      }
      if (active.length !== ids.length) throw new BadRequestError('One or more member IDs are invalid', 'INVALID_MEMBER_IDS');
      return tx.conversation.create({
        data: {
          type: 'group', name, description, isPrivate: true,
          members: { create: [
            { userId: currentUserId, role: 'owner' },
            ...uniqueMemberIds.map(userId => ({ userId, role: 'member' })),
          ] },
        },
        include: conversationInclude,
      });
    });

    res.status(201).json(createApiResponse(true, { conversation: serializeConversation(conversation, currentUserId) }));
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/conversations — List Conversations with Cursor Pagination
export async function listConversations(req, res, next) {
  try {
    const currentUserId = req.user.id || req.user.id;
    const limit = parseInt(req.query.limit, 10) || 20;
    const cursor = req.query.cursor ? new Date(req.query.cursor) : null;

    const where = {
      members: {
        some: { userId: currentUserId }
      }
    };

    if (cursor) {
      where.updatedAt = { lt: cursor };
    }

    const conversations = await prisma.conversation.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: limit + 1,
      include: conversationInclude
    });

    const hasNextPage = conversations.length > limit;
    const items = hasNextPage ? conversations.slice(0, limit) : conversations;
    const nextCursor = hasNextPage ? items[items.length - 1].updatedAt.toISOString() : null;

    res.status(200).json(
      createApiResponse(true, {
        conversations: items.map((item) => serializeConversation(item, currentUserId)),
        pagination: {
          limit,
          hasNextPage,
          nextCursor,
        },
      })
    );
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/conversations/:id — Get Conversation Details
export async function getConversationById(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: conversationInclude
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    res.status(200).json(createApiResponse(true, { conversation: serializeConversation(conversation, currentUserId) }));
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/conversations/:id/presence — Snapshot for the active direct conversation
export async function getDirectPresence(req, res, next) {
  try {
    const conversation = await prisma.conversation.findFirst({
      where: {
        id: req.params.id,
        type: 'direct',
        members: { some: { userId: req.user.id } },
      },
      select: {
        members: {
          where: { userId: { not: req.user.id } },
          take: 1,
          select: { user: { select: { id: true, privacySettings: true, lastSeen: true } } },
        },
      },
    });
    if (!conversation) throw new NotFoundError('Direct conversation not found', 'CONVERSATION_NOT_FOUND');
    const peer = conversation.members[0]?.user;
    const privacy = peer && await hasDirectBlock(prisma, req.user.id, peer.id)
      ? {} : presencePrivacy(peer?.privacySettings);

    const showOnline = privacy?.showOnlineStatus === true;
    const showLastSeen = privacy?.showLastSeen === true;
    const distributed = env.SOCKET_REDIS_URL && (showOnline || showLastSeen)
      ? await readDistributedPresence(peer.id)
      : null;
    const status = showOnline
      ? env.SOCKET_REDIS_URL ? distributed?.status ?? null
        : presenceManager.getConnectionCount(peer.id) > 0 ? 'online' : 'offline'
      : null;
    const lastSeen = showLastSeen
      ? env.SOCKET_REDIS_URL ? distributed?.lastSeen ?? null : peer.lastSeen
      : null;
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(createApiResponse(true, { status, lastSeen }));
  } catch (error) {
    next(error);
  }
}

// PATCH /api/v1/conversations/:id — Update Group Details
export async function updateGroup(req, res, next) {
  try {
    const { id } = req.params;
    const { name, description, avatarUrl, announcementOnly } = req.body;
    const currentUserId = req.user.id || req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: conversationInclude
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    if (conversation.type === 'direct') {
      throw new BadRequestError('Cannot edit details of a direct message conversation', 'CANNOT_EDIT_DIRECT');
    }

    const member = conversation.members.find((m) => m.userId === currentUserId);
    if (!member || (member.role !== 'owner' && member.role !== 'admin')) {
      throw new ForbiddenError('Only group owners and admins can edit group details', 'PERMISSION_DENIED');
    }

    const dataToUpdate = {};
    if (name !== undefined) dataToUpdate.name = name;
    if (description !== undefined) dataToUpdate.description = description;
    if (avatarUrl !== undefined) dataToUpdate.avatarUrl = avatarUrl;

    const updatedConversation = await prisma.$transaction(async (db) => {
      const [locked] = await db.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${id} FOR UPDATE`;
      if (!locked) throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
      const [manager] = await db.$queryRaw`
        SELECT role FROM "ConversationMember" WHERE "userId" = ${currentUserId}
          AND "conversationId" = ${id} FOR SHARE
      `;
      if (!manager || !['owner', 'admin'].includes(manager.role)) {
        throw new ForbiddenError('Only group owners and admins can edit group details', 'PERMISSION_DENIED');
      }
      if (announcementOnly !== undefined) {
        if (manager.role !== 'owner') throw new ForbiddenError('Only the group owner can change posting rules', 'PERMISSION_DENIED');
        dataToUpdate.announcementOnly = announcementOnly;
      }
      return db.conversation.update({ where: { id }, data: dataToUpdate, include: conversationInclude });
    });
    if (announcementOnly !== undefined) {
      try {
        getIO().to(`conversation:${id}`).emit(SOCKET_EVENTS.CONVERSATION_POSTING_CHANGED, { conversationId: id, announcementOnly });
      } catch {
        // The database remains authoritative when a realtime service is unavailable.
      }
    }

    res.status(200).json(
      createApiResponse(true, { conversation: serializeConversation(updatedConversation, currentUserId), message: 'Group updated successfully' })
    );
  } catch (error) {
    next(error);
  }
}

// Lock group lifecycle writes before inspecting mutable membership or owner roles.
async function lockGroup(db, id, directCode = 'DIRECT_MEMBERSHIP_UNSUPPORTED') {
  const [room] = await db.$queryRaw`
    SELECT "id", "type", "communityId", "name" FROM "Conversation"
    WHERE "id" = ${id} FOR NO KEY UPDATE
  `;
  if (!room) throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
  if (room.type === 'direct') throw new BadRequestError('Direct conversations do not support group membership changes.', directCode);
  return room;
}

// POST /api/v1/conversations/:id/members — Add Members to Group
export async function addMembers(req, res, next) {
  try {
    const { id } = req.params;
    const { memberIds } = req.body;
    const currentUserId = req.user.id || req.user.id;

    const { conversation: updatedConversation, newMemberIds } = await prisma.$transaction(async db => {
      if (!await lockActiveAccounts(db, [currentUserId, ...memberIds])) throw new BadRequestError('An account is unavailable.', 'INVALID_USER_IDS');
      const room = await lockGroup(db, id, 'CANNOT_ADD_TO_DIRECT');
      const [manager] = await db.$queryRaw`
        SELECT role FROM "ConversationMember" WHERE "conversationId" = ${id} AND "userId" = ${currentUserId} FOR SHARE
      `;
      if (!manager || !['owner', 'admin'].includes(manager.role)) {
        throw new ForbiddenError('Only group owners and admins can add members', 'PERMISSION_DENIED');
      }
      if (room.communityId) throw new ForbiddenError('Members join this channel from its community.', 'COMMUNITY_CHANNEL_MEMBERSHIP');
      const existing = await db.conversationMember.findMany({ where: { conversationId: id }, select: { userId: true } });
      const existingIds = new Set(existing.map(member => member.userId));
      const newMemberIds = [...new Set(memberIds)].filter(memberId => !existingIds.has(memberId));
      if (!newMemberIds.length) throw new BadRequestError('All specified users are already members of this group', 'ALREADY_MEMBERS');
      const users = await db.user.findMany({ where: { id: { in: newMemberIds }, accountStatus: 'active' }, select: { id: true } });
      if (users.length !== newMemberIds.length) throw new BadRequestError('One or more user IDs are invalid', 'INVALID_USER_IDS');
      await db.conversationMember.createMany({ data: newMemberIds.map(userId => ({ userId, conversationId: id, role: 'member' })) });
      const conversation = await db.conversation.findUniqueOrThrow({ where: { id }, include: conversationInclude });
      return { conversation, newMemberIds };
    });

    newMemberIds.forEach((mId) => {
      triggerNotification({
        recipientId: mId,
        actorId: currentUserId,
        type: 'group_invite',
        entityId: id,
        entityModel: 'Conversation',
        content: `You were added to the group "${updatedConversation.name}"`,
      }).catch(console.error);
    });

    res.status(200).json(
      createApiResponse(true, { conversation: serializeConversation(updatedConversation, currentUserId), message: `${newMemberIds.length} member(s) added successfully` })
    );
  } catch (error) {
    next(error);
  }
}

function revokeGroupSubscription(userId, conversationId) {
  let io;
  try { io = getIO(); } catch { return; }
  const userRoom = `user:${userId}`;
  io.in(userRoom).socketsLeave(`conversation:${conversationId}`);
  io.to(userRoom).emit(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, { conversationId });
}

// DELETE /api/v1/conversations/:id/members/:userId — Remove Member from Group
export async function removeMember(req, res, next) {
  try {
    const { id, userId } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: conversationInclude
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    if (conversation.type === 'direct') {
      throw new BadRequestError('Cannot remove members from a direct message conversation', 'CANNOT_REMOVE_FROM_DIRECT');
    }

    const currentMember = conversation.members.find((m) => m.userId === currentUserId);
    if (!currentMember) {
      throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
    }

    const targetMember = conversation.members.find((m) => m.userId === userId);
    if (!targetMember) {
      throw new NotFoundError('Target user is not a member of this conversation', 'TARGET_NOT_MEMBER');
    }

    const isSelf = userId === currentUserId;

    await prisma.$transaction(async (db) => {
      if (!await lockActiveAccounts(db, [currentUserId, userId])) throw new BadRequestError('An account is unavailable.', 'TARGET_NOT_MEMBER');
      const room = await lockGroup(db, id);
      const locked = await db.$queryRaw`
        SELECT "userId", role FROM "ConversationMember"
        WHERE "conversationId" = ${id} AND "userId" IN (${currentUserId}, ${userId})
        ORDER BY "userId" FOR UPDATE
      `;
      const actor = locked.find((member) => member.userId === currentUserId);
      const target = locked.find((member) => member.userId === userId);
      if (!actor) throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
      if (!target) throw new NotFoundError('Target user is not a member of this conversation', 'TARGET_NOT_MEMBER');
      if (!isSelf && !mayRemoveGroupMember(actor.role, target.role)) {
        throw new ForbiddenError('Your group role cannot remove this member', 'PERMISSION_DENIED');
      }
      if (isSelf && target.role === 'owner') {
        if (room.communityId) throw new ForbiddenError('Transfer channel ownership before leaving.', 'TRANSFER_CHANNEL_OWNERSHIP_FIRST');
        throw new BadRequestError('Use the leave-group action or transfer ownership first.', 'OWNER_MUST_TRANSFER');
      }
      await db.conversationMember.delete({ where: { userId_conversationId: { userId, conversationId: id } } });
      if (!isSelf) await db.groupModerationEvent.create({
        data: { conversationId: id, actorId: currentUserId, targetId: userId, action: 'member_removed', previousRole: target.role },
      });
    });

    revokeGroupSubscription(userId, id);

    res.status(200).json(
      createApiResponse(true, { message: isSelf ? 'You left the group' : 'Member removed successfully' })
    );
  } catch (error) {
    next(error);
  }
}

// PATCH /api/v1/conversations/:id/members/:userId/role — Promote/Demote Admin Role
export async function updateMemberRole(req, res, next) {
  try {
    const { id, userId } = req.params;
    const { role } = req.body; // 'admin' or 'member'
    const currentUserId = req.user.id || req.user.id;

    const conversation = await prisma.conversation.findUnique({
      where: { id },
      include: conversationInclude
    });

    if (!conversation) {
      throw new NotFoundError('Conversation not found', 'CONVERSATION_NOT_FOUND');
    }

    const currentMember = conversation.members.find((m) => m.userId === currentUserId);
    if (!currentMember || currentMember.role !== 'owner') {
      throw new ForbiddenError('Only the group owner can promote or demote admin roles', 'PERMISSION_DENIED');
    }

    const targetMember = conversation.members.find((m) => m.userId === userId);
    if (!targetMember) {
      throw new NotFoundError('Target user is not a member of this conversation', 'TARGET_NOT_MEMBER');
    }

    if (userId === currentUserId) {
      throw new BadRequestError('Owner role cannot be changed via role update. Use transfer ownership.', 'INVALID_OPERATION');
    }

    const { conversation: updatedConversation, changed } = await prisma.$transaction(async (db) => {
      if (!await lockActiveAccounts(db, [currentUserId, userId])) throw new BadRequestError('An account is unavailable.', 'TARGET_NOT_MEMBER');
      await lockGroup(db, id);
      const locked = await db.$queryRaw`
        SELECT "userId", role FROM "ConversationMember"
        WHERE "conversationId" = ${id} AND "userId" IN (${currentUserId}, ${userId})
        ORDER BY "userId" FOR UPDATE
      `;
      if (locked.find((member) => member.userId === currentUserId)?.role !== 'owner') {
        throw new ForbiddenError('Only the group owner can assign roles', 'PERMISSION_DENIED');
      }
      const target = locked.find((member) => member.userId === userId);
      if (!target) throw new NotFoundError('Target user is not a member of this conversation', 'TARGET_NOT_MEMBER');
      if (target.role === 'owner') throw new BadRequestError('Use transfer ownership to change the owner', 'INVALID_OPERATION');
      if (target.role === role) return {
        conversation: await db.conversation.findUniqueOrThrow({ where: { id }, include: conversationInclude }), changed: false,
      };
      await db.conversationMember.update({
        where: { userId_conversationId: { userId, conversationId: id } },
        data: { role },
      });
      await db.groupModerationEvent.create({
        data: { conversationId: id, actorId: currentUserId, targetId: userId,
          action: 'role_assigned', previousRole: target.role, newRole: role },
      });
      return { conversation: await db.conversation.findUniqueOrThrow({ where: { id }, include: conversationInclude }), changed: true };
    });

    if (changed) triggerNotification({
      recipientId: userId,
      actorId: currentUserId,
      type: 'role_change',
      entityId: id,
      entityModel: 'Conversation',
      content: `Your role in "${updatedConversation.name}" was updated to ${role}`,
    }).catch(console.error);

    res.status(200).json(
      createApiResponse(true, {
        conversation: serializeConversation(updatedConversation, currentUserId),
        message: `Member role updated to ${role}`,
      })
    );
  } catch (error) {
    next(error);
  }
}

// POST /api/v1/conversations/:id/leave — Leave Group
export async function leaveGroup(req, res, next) {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user.id;

    const deleted = await prisma.$transaction(async db => {
      const room = await lockGroup(db, id);
      const members = await db.$queryRaw`
        SELECT "userId", role, "joinedAt" FROM "ConversationMember"
        WHERE "conversationId" = ${id} ORDER BY "userId" FOR UPDATE
      `;
      const leaving = members.find(member => member.userId === currentUserId);
      if (!leaving) throw new ForbiddenError('You are not a member of this conversation', 'NOT_A_MEMBER');
      if (room.communityId && leaving.role === 'owner') {
        throw new ForbiddenError('Transfer channel ownership before leaving.', 'TRANSFER_CHANNEL_OWNERSHIP_FIRST');
      }
      if (leaving.role === 'owner' && members.length > 1) {
        const remaining = members.filter(member => member.userId !== currentUserId)
          .sort((a, b) => Number(b.role === 'admin') - Number(a.role === 'admin')
            || a.joinedAt.getTime() - b.joinedAt.getTime() || a.userId.localeCompare(b.userId));
        await db.conversationMember.update({ where: { userId_conversationId: { userId: remaining[0].userId, conversationId: id } },
          data: { role: 'owner' } });
      }
      await db.conversationMember.delete({ where: { userId_conversationId: { userId: currentUserId, conversationId: id } } });
      if (!room.communityId && members.length === 1) {
        await db.conversation.delete({ where: { id } });
        return true;
      }
      return false;
    });
    revokeGroupSubscription(currentUserId, id);
    res.status(200).json(createApiResponse(true, {
      message: deleted ? 'Left group. Conversation deleted as no members remained.' : 'You left the group successfully',
    }));
  } catch (error) {
    next(error);
  }
}

// POST /api/v1/conversations/:id/transfer-ownership — Transfer Group Ownership
export async function transferOwnership(req, res, next) {
  try {
    const { id } = req.params;
    const { newOwnerId } = req.body;
    const currentUserId = req.user.id || req.user.id;

    if (newOwnerId === currentUserId) throw new BadRequestError('You are already the owner of this group', 'ALREADY_OWNER');
    const updatedConversation = await prisma.$transaction(async db => {
      if (!await lockActiveAccounts(db, [currentUserId, newOwnerId])) throw new BadRequestError('An account is unavailable.', 'TARGET_NOT_MEMBER');
      await lockGroup(db, id);
      const members = await db.$queryRaw`
        SELECT "userId", role FROM "ConversationMember"
        WHERE "conversationId" = ${id} AND "userId" IN (${currentUserId}, ${newOwnerId})
        ORDER BY "userId" FOR UPDATE
      `;
      if (members.find(member => member.userId === currentUserId)?.role !== 'owner') {
        throw new ForbiddenError('Only the current group owner can transfer ownership', 'PERMISSION_DENIED');
      }
      if (!members.some(member => member.userId === newOwnerId)) {
        throw new BadRequestError('New owner must be an existing member of the group', 'TARGET_NOT_MEMBER');
      }
      await db.conversationMember.update({ where: { userId_conversationId: { userId: currentUserId, conversationId: id } },
        data: { role: 'admin' } });
      await db.conversationMember.update({ where: { userId_conversationId: { userId: newOwnerId, conversationId: id } },
        data: { role: 'owner' } });
      return db.conversation.findUniqueOrThrow({ where: { id }, include: conversationInclude });
    });

    res.status(200).json(
      createApiResponse(true, { conversation: serializeConversation(updatedConversation, currentUserId), message: 'Group ownership transferred successfully' })
    );
  } catch (error) {
    next(error);
  }
}
