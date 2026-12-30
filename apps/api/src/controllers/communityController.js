import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const idPattern = /^[a-z0-9_-]{1,100}$/i;
const notAvailable = () => new NotFoundError('Community not found.', 'COMMUNITY_NOT_FOUND');

export function requireCommunities(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.COMMUNITIES_ENABLED) return next(notAvailable());
  next();
}

const visibleTo = (userId) => ({ OR: [{ visibility: 'public' }, { members: { some: { userId } } }] });
const selection = (userId) => ({
  id: true, name: true, description: true, visibility: true,
  members: { where: { userId }, select: { role: true }, take: 1 },
});
const compact = ({ members, ...community }) => ({ ...community, viewerRole: members[0]?.role ?? null });

export async function listCommunities(req, res, next) {
  try {
    const userId = req.user.id;
    const { cursor } = req.query;
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    if ((cursor != null && (typeof cursor !== 'string' || !idPattern.test(cursor)))
      || (req.query.limit !== undefined && typeof req.query.limit !== 'string')
      || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new BadRequestError('Invalid community page.', 'INVALID_COMMUNITY_PAGE');
    }
    const rows = await prisma.communitySpace.findMany({
      where: { ...visibleTo(userId), ...(cursor ? { id: { gt: cursor } } : {}) },
      select: selection(userId), orderBy: { id: 'asc' }, take: limit + 1,
    });
    const page = rows.slice(0, limit);
    res.json(createApiResponse(true, { communities: page.map(compact), nextCursor: rows.length > limit ? page.at(-1).id : null }));
  } catch (error) { next(error); }
}

export async function getCommunity(req, res, next) {
  try {
    const data = await prisma.communitySpace.findFirst({ where: { id: req.params.id, ...visibleTo(req.user.id) }, select: selection(req.user.id) });
    if (!data) throw notAvailable();
    res.json(createApiResponse(true, { community: compact(data) }));
  } catch (error) { next(error); }
}

export async function createCommunity(req, res, next) {
  try {
    const { name: rawName, description: rawDescription = '', visibility = 'private' } = req.body ?? {};
    const name = typeof rawName === 'string' ? rawName.trim() : '';
    const description = typeof rawDescription === 'string' ? rawDescription.trim() : null;
    if (!name || name.length > 100 || description === null || description.length > 500 || !['private', 'public'].includes(visibility)) {
      throw new BadRequestError('Provide a name and valid community visibility.', 'INVALID_COMMUNITY');
    }
    const userId = req.user.id;
    const created = await prisma.$transaction(async tx => {
      const active = await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}
        AND "accountStatus" = 'active' FOR KEY SHARE`;
      if (!active.length) throw notAvailable();
      return tx.communitySpace.create({
        data: { name, description, visibility, members: { create: { userId, role: 'owner' } } },
        select: selection(userId),
      });
    });
    res.status(201).json(createApiResponse(true, { community: compact(created) }));
  } catch (error) { next(error); }
}

export async function joinPublicCommunity(req, res, next) {
  try {
    const userId = req.user.id;
    const communityId = req.params.id;
    const result = await prisma.$transaction(async (tx) => {
      const [current] = await tx.$queryRaw`SELECT "id", "visibility" FROM "CommunitySpace" WHERE "id" = ${communityId} FOR SHARE`;
      if (!current || current.visibility !== 'public') throw notAvailable();
      const banned = await tx.communityBan.findUnique({ where: { communityId_userId: { communityId, userId } } });
      if (banned) throw notAvailable();
      await tx.communitySpaceMember.createMany({ data: [{ communityId, userId, role: 'member' }], skipDuplicates: true });
      return tx.communitySpace.findUniqueOrThrow({ where: { id: communityId }, select: selection(userId) });
    });
    res.json(createApiResponse(true, { community: compact(result) }));
  } catch (error) { next(error); }
}
