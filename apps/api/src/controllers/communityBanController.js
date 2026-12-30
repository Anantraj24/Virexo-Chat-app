import { lockActiveAccounts } from '../services/activeAccountLocks.js';
import { createApiResponse, SOCKET_EVENTS } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { getIO } from '../socket/socketServer.js';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors.js';

const hidden = () => new NotFoundError('Community not found.', 'COMMUNITY_NOT_FOUND');
const validId = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/i.test(value);

async function requireOwner(tx, id, userId) {
  const [space] = await tx.$queryRaw`SELECT id FROM "CommunitySpace" WHERE id = ${id} FOR UPDATE`;
  if (!space) throw hidden();
  const [membership] = await tx.$queryRaw`
    SELECT role FROM "CommunitySpaceMember" WHERE "communityId" = ${id} AND "userId" = ${userId} FOR SHARE
  `;
  if (membership?.role !== 'owner') throw hidden();
}

function evict(userId, conversations) {
  let io;
  try { io = getIO(); } catch { return; }
  const accountRoom = `user:${userId}`;
  for (const { conversationId } of conversations) {
    io.in(accountRoom).socketsLeave(`conversation:${conversationId}`);
    io.to(accountRoom).emit(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, { conversationId });
  }
}

export async function banCommunityMember(req, res, next) {
  try {
    const { id, userId } = req.params;
    if (!validId(userId) || userId === req.user.id) throw new BadRequestError('Select another community member.', 'INVALID_COMMUNITY_MEMBER');
    const revoked = await prisma.$transaction(async (tx) => {
      if (!await lockActiveAccounts(tx, [req.user.id, userId])) throw hidden();
      await requireOwner(tx, id, req.user.id);
      const [member] = await tx.$queryRaw`
        SELECT role FROM "CommunitySpaceMember" WHERE "communityId" = ${id} AND "userId" = ${userId} FOR UPDATE
      `;
      if (!member) {
        const alreadyBanned = await tx.communityBan.findUnique({ where: { communityId_userId: { communityId: id, userId } } });
        if (alreadyBanned) return [];
        throw hidden();
      }
      if (member.role === 'owner') throw hidden();
      const memberships = await tx.$queryRaw`
        SELECT m."conversationId", m.role FROM "ConversationMember" m
        JOIN "Conversation" c ON c.id = m."conversationId"
        WHERE m."userId" = ${userId} AND c."communityId" = ${id}
        ORDER BY c.id FOR UPDATE OF m
      `;
      if (memberships.some(({ role }) => role === 'owner')) {
        throw new AppError('Transfer that person’s channel ownership before removing them.', 409, 'COMMUNITY_CHANNEL_OWNER');
      }
      await tx.communityBan.create({ data: { communityId: id, userId } });
      await tx.communitySpaceMember.delete({ where: { communityId_userId: { communityId: id, userId } } });
      await tx.conversationMember.deleteMany({
        where: { userId, conversationId: { in: memberships.map(({ conversationId }) => conversationId) } },
      });
      await tx.communityInvite.updateMany({ where: { communityId: id, recipientId: userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return memberships;
    });
    evict(userId, revoked);
    res.status(204).end();
  } catch (error) { next(error); }
}

export async function unbanCommunityMember(req, res, next) {
  try {
    const { id, userId } = req.params;
    await prisma.$transaction(async (tx) => {
      await requireOwner(tx, id, req.user.id);
      await tx.communityBan.deleteMany({ where: { communityId: id, userId } });
    });
    res.status(204).end();
  } catch (error) { next(error); }
}

export async function listCommunityMembers(req, res, next) {
  try {
    const { id } = req.params;
    const { cursor, banned } = req.query;
    if ((cursor != null && !validId(cursor)) || (banned != null && banned !== 'true')) throw new BadRequestError('Invalid member page.', 'INVALID_COMMUNITY_MEMBER_PAGE');
    const result = await prisma.$transaction(async (tx) => {
      await requireOwner(tx, id, req.user.id);
      const where = { communityId: id, ...(cursor ? { userId: { gt: cursor } } : {}) };
      const members = banned === 'true'
        ? (await tx.communityBan.findMany({
          where, orderBy: { userId: 'asc' }, take: 51,
          select: { userId: true, user: { select: { username: true } } },
        })).map((row) => ({ ...row, role: 'banned' }))
        : await tx.communitySpaceMember.findMany({
          where, orderBy: { userId: 'asc' }, take: 51,
          select: { userId: true, role: true, user: { select: { username: true } } },
        });
      const page = members.slice(0, 50);
      return { members: page, nextCursor: members.length > 50 ? page.at(-1).userId : null };
    });
    res.json(createApiResponse(true, result));
  } catch (error) { next(error); }
}
