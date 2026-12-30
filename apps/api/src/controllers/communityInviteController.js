import { lockActiveAccounts } from '../services/activeAccountLocks.js';
import { createHash, randomBytes } from 'node:crypto';
import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const hash = (code) => createHash('sha256').update(code).digest('hex');
const invalid = () => new NotFoundError('This community invitation is not available.', 'COMMUNITY_INVITE_UNAVAILABLE');
const inviteView = {
  id: true, expiresAt: true,
  recipient: { select: { username: true } },
};

async function requirePrivateOwner(tx, communityId, userId) {
  const [row] = await tx.$queryRaw`
    SELECT c.id FROM "CommunitySpace" c
    JOIN "CommunitySpaceMember" m ON c.id = m."communityId"
    WHERE c.id = ${communityId} AND c.visibility = 'private'
    AND m."userId" = ${userId} AND m.role = 'owner'
    FOR SHARE OF c, m
  `;
  if (!row) throw invalid();
}

export async function listCommunityInvites(req, res, next) {
  try {
    const invites = await prisma.$transaction(async (tx) => {
      await requirePrivateOwner(tx, req.params.id, req.user.id);
      return tx.communityInvite.findMany({
        where: { communityId: req.params.id, revokedAt: null, acceptedAt: null, expiresAt: { gt: new Date() } },
        orderBy: [{ expiresAt: 'desc' }, { id: 'desc' }], take: 50, select: inviteView,
      });
    });
    res.json(createApiResponse(true, { invites }));
  } catch (error) { next(error); }
}

export async function issueCommunityInvite(req, res, next) {
  try {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    if (!/^[a-z0-9_]{3,30}$/i.test(username)) {
      throw new BadRequestError('Enter the recipient’s exact Virexo username.', 'INVALID_COMMUNITY_INVITE_RECIPIENT');
    }
    const communityId = req.params.id;
    const issuerId = req.user.id;
    const code = randomBytes(32).toString('base64url');
    const invite = await prisma.$transaction(async (tx) => {
      const candidate = await tx.user.findUnique({ where: { username }, select: { id: true } });
      if (!candidate || !await lockActiveAccounts(tx, [issuerId, candidate.id])) throw invalid();
      await requirePrivateOwner(tx, communityId, issuerId);
      const recipient = await tx.user.findFirst({
        where: { id: candidate.id, username, accountStatus: 'active', communitySpaces: { none: { communityId } }, communityBans: { none: { communityId } } }, select: { id: true },
      });
      if (!recipient) throw invalid();
      const recipientId = recipient.id;
      const values = { issuerId, codeHash: hash(code), expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) };
      return tx.communityInvite.upsert({
        where: { communityId_recipientId: { communityId, recipientId } },
        create: { communityId, recipientId, ...values }, update: { ...values, acceptedAt: null, revokedAt: null },
        select: inviteView,
      });
    });
    res.status(201).json(createApiResponse(true, { invite: { ...invite, code } }));
  } catch (error) { next(error); }
}

export async function acceptCommunityInvite(req, res, next) {
  try {
    const code = req.body?.code;
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw invalid();
    const userId = req.user.id;
    const community = await prisma.$transaction(async (tx) => {
      if (!await lockActiveAccounts(tx, [userId])) throw invalid();
      const usable = { recipientId: userId, codeHash: hash(code), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } };
      const invite = await tx.communityInvite.findFirst({ where: usable, select: { id: true, communityId: true, issuerId: true } });
      if (!invite) throw invalid();
      await requirePrivateOwner(tx, invite.communityId, invite.issuerId);
      const banned = await tx.communityBan.findUnique({ where: { communityId_userId: { communityId: invite.communityId, userId } } });
      if (banned) throw invalid();
      const [locked] = await tx.$queryRaw`SELECT id FROM "CommunityInvite" WHERE id = ${invite.id} FOR UPDATE`;
      if (!locked) throw invalid();
      const now = new Date();
      const updated = await tx.communityInvite.updateMany({
        where: { ...usable, id: invite.id, expiresAt: { gt: now } }, data: { acceptedAt: now },
      });
      if (updated.count !== 1) throw invalid();
      await tx.communitySpaceMember.createMany({
        data: [{ communityId: invite.communityId, userId, role: 'member' }], skipDuplicates: true,
      });
      return tx.communitySpace.findUniqueOrThrow({
        where: { id: invite.communityId }, select: { id: true, name: true, description: true, visibility: true },
      });
    });
    res.json(createApiResponse(true, { community: { ...community, viewerRole: 'member' } }));
  } catch (error) { next(error); }
}

export async function revokeCommunityInvite(req, res, next) {
  try {
    await prisma.$transaction(async (tx) => {
      await requirePrivateOwner(tx, req.params.id, req.user.id);
      await tx.communityInvite.updateMany({
        where: { id: req.params.inviteId, communityId: req.params.id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
    res.status(204).end();
  } catch (error) { next(error); }
}
