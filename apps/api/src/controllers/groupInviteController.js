import { lockActiveAccounts } from '../services/activeAccountLocks.js';
import { createHash, randomBytes } from 'node:crypto';
import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const codeHash = (code) => createHash('sha256').update(code).digest('hex');
const unavailable = () => new NotFoundError('This group invitation is not available.', 'INVITE_UNAVAILABLE');

export function requireGroupInvites(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.GROUP_INVITES_ENABLED) return next(unavailable());
  next();
}

async function requireManager(db, conversationId, userId, concealRole = false) {
  const [room] = await db.$queryRaw`SELECT id FROM "Conversation" WHERE id = ${conversationId} FOR NO KEY UPDATE`;
  if (!room) throw unavailable();
  const [member] = await db.$queryRaw`
    SELECT m.role, c.type, c."communityId"
    FROM "ConversationMember" m
    JOIN "Conversation" c ON c.id = m."conversationId"
    WHERE m."userId" = ${userId} AND m."conversationId" = ${conversationId}
    FOR SHARE OF m
  `;
  if (!member || member.type !== 'group' || member.communityId) throw unavailable();
  if (member.role !== 'owner' && member.role !== 'admin') {
    if (concealRole) throw unavailable();
    throw new ForbiddenError('Only the group owner or an admin can manage invitations.', 'INVITE_NOT_ALLOWED');
  }
}

export async function issueGroupInvite(req, res, next) {
  try {
    const { id: conversationId } = req.params;
    const recipientId = req.body?.recipientId;
    const inviterId = req.user.id;
    if (typeof recipientId !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(recipientId) || recipientId === inviterId) {
      throw new BadRequestError('Provide a valid invited account.', 'INVALID_INVITE_RECIPIENT');
    }
    const code = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const invite = await prisma.$transaction(async (db) => {
      if (!await lockActiveAccounts(db, [inviterId, recipientId])) throw unavailable();
      await requireManager(db, conversationId, inviterId);
      const recipient = await db.user.findFirst({ where: { id: recipientId, accountStatus: 'active' }, select: { id: true } });
      const member = await db.conversationMember.findUnique({
        where: { userId_conversationId: { userId: recipientId, conversationId } }, select: { id: true },
      });
      if (!recipient || member) throw unavailable();

      return db.groupInvite.upsert({
        where: { conversationId_recipientId: { conversationId, recipientId } },
        create: { conversationId, recipientId, inviterId, codeHash: codeHash(code), expiresAt },
        update: { inviterId, codeHash: codeHash(code), expiresAt, revokedAt: null, acceptedAt: null },
        select: { id: true, expiresAt: true },
      });
    });
    res.status(201).json(createApiResponse(true, { invite: { ...invite, code } }));
  } catch (error) {
    next(error);
  }
}

export async function revokeGroupInvite(req, res, next) {
  try {
    const { id: conversationId, inviteId } = req.params;
    await prisma.$transaction(async (db) => {
      await requireManager(db, conversationId, req.user.id);
      await db.groupInvite.updateMany({
        where: { id: inviteId, conversationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() },
      });
    });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

export async function acceptGroupInvite(req, res, next) {
  try {
    const code = req.body?.code;
    if (typeof code !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(code)) throw unavailable();
    const recipientId = req.user.id;
    const now = new Date();
    const conversationId = await prisma.$transaction(async (db) => {
      if (!await lockActiveAccounts(db, [recipientId])) throw unavailable();
      const usable = { codeHash: codeHash(code), recipientId, expiresAt: { gt: now }, acceptedAt: null, revokedAt: null };
      const invite = await db.groupInvite.findFirst({ where: usable, select: { conversationId: true, inviterId: true } });
      if (!invite) throw unavailable();
      await requireManager(db, invite.conversationId, invite.inviterId, true);
      const accepted = await db.groupInvite.updateMany({ where: usable, data: { acceptedAt: now } });
      if (accepted.count !== 1) throw unavailable();
      await db.conversationMember.upsert({
        where: { userId_conversationId: { userId: recipientId, conversationId: invite.conversationId } },
        create: { userId: recipientId, conversationId: invite.conversationId, role: 'member' },
        update: {},
      });
      return invite.conversationId;
    });
    res.json(createApiResponse(true, { conversationId }));
  } catch (error) {
    next(error);
  }
}
