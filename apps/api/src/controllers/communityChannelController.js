import { lockActiveAccounts } from '../services/activeAccountLocks.js';
import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const CHANNEL_LIMIT = 50;
const unavailable = () => new NotFoundError('Community channel not found.', 'COMMUNITY_CHANNEL_NOT_FOUND');
const channelFields = {
  id: true, name: true, description: true, announcementOnly: true,
};
const selection = (userId) => ({
  ...channelFields,
  members: { where: { userId }, select: { role: true }, take: 1 },
});
const compact = ({ members, ...channel }) => ({ ...channel, joined: members.length > 0 });

async function requireMembership(tx, communityId, userId) {
  const [membership] = await tx.$queryRaw`
    SELECT role FROM "CommunitySpaceMember"
    WHERE "communityId" = ${communityId} AND "userId" = ${userId}
    FOR SHARE
  `;
  if (!membership) throw unavailable();
  return membership;
}

export async function listChannels(req, res, next) {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const channels = await prisma.$transaction(async (tx) => {
      await requireMembership(tx, id, userId);
      return tx.conversation.findMany({
        where: { communityId: id }, select: selection(userId),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: CHANNEL_LIMIT,
      });
    });
    res.json(createApiResponse(true, { channels: channels.map(compact) }));
  } catch (error) { next(error); }
}

export async function createChannel(req, res, next) {
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const { name: rawName, description: rawDescription = '', announcementOnly = false } = req.body ?? {};
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const description = typeof rawDescription === 'string' ? rawDescription.trim() : null;
    if (!name || name.length > 100 || description == null || description.length > 500 || typeof announcementOnly !== 'boolean') {
      throw new BadRequestError('Provide a valid channel name, description and posting mode.', 'INVALID_COMMUNITY_CHANNEL');
    }
    const channel = await prisma.$transaction(async (tx) => {
      if (!await lockActiveAccounts(tx, [userId])) throw unavailable();
      // Serialize creation and keep lock order consistent with community join.
      const [space] = await tx.$queryRaw`SELECT id FROM "CommunitySpace" WHERE id = ${id} FOR NO KEY UPDATE`;
      if (!space) throw unavailable();
      const member = await requireMembership(tx, id, userId);
      if (member.role !== 'owner') throw new ForbiddenError('Only the community owner can create a channel.', 'CHANNEL_CREATION_FORBIDDEN');
      if (await tx.conversation.count({ where: { communityId: id } }) >= CHANNEL_LIMIT) {
        throw new AppError('This community has reached its channel limit.', 409, 'COMMUNITY_CHANNEL_LIMIT');
      }
      return tx.conversation.create({
        data: {
          type: 'group', isPrivate: true, communityId: id, name, description, announcementOnly,
          members: { create: { userId, role: 'owner' } },
        },
        select: selection(userId),
      });
    });
    res.status(201).json(createApiResponse(true, { channel: compact(channel) }));
  } catch (error) { next(error); }
}

export async function joinChannel(req, res, next) {
  try {
    const { id, channelId } = req.params;
    const userId = req.user.id;
    const channel = await prisma.$transaction(async (tx) => {
      if (!await lockActiveAccounts(tx, [userId])) throw unavailable();
      await requireMembership(tx, id, userId);
      const match = await tx.conversation.findFirst({
        where: { id: channelId, communityId: id }, select: channelFields,
      });
      if (!match) throw unavailable();
      await tx.conversationMember.createMany({
        data: [{ conversationId: channelId, userId, role: 'member' }], skipDuplicates: true,
      });
      return { ...match, joined: true };
    });
    res.json(createApiResponse(true, { channel }));
  } catch (error) { next(error); }
}
