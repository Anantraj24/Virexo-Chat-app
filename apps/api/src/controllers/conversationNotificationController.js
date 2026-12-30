import prisma from '../config/prisma.js';
import { createApiResponse } from '@virexo/shared';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const unavailable = () => new NotFoundError('Conversation notification preference not found.', 'CONVERSATION_PREFERENCE_NOT_FOUND');

export async function getConversationNotificationPreference(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const member = await prisma.conversationMember.findUnique({
      where: { userId_conversationId: { userId: req.user.id, conversationId: req.params.id } },
      select: { mute: { select: { memberId: true } } },
    });
    if (!member) throw unavailable();
    res.json(createApiResponse(true, { muted: Boolean(member.mute) }));
  } catch (error) { next(error); }
}

export async function putConversationNotificationPreference(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { muted } = req.body ?? {};
    if (typeof muted !== 'boolean' || Object.keys(req.body).length !== 1) {
      throw new BadRequestError('Provide a boolean muted preference.', 'INVALID_CONVERSATION_PREFERENCE');
    }
    await prisma.$transaction(async tx => {
      const [member] = await tx.$queryRaw`
        SELECT "id" FROM "ConversationMember"
        WHERE "userId" = ${req.user.id} AND "conversationId" = ${req.params.id}
        FOR NO KEY UPDATE
      `;
      if (!member) throw unavailable();
      if (muted) await tx.conversationMute.upsert({
        where: { memberId: member.id }, create: { memberId: member.id }, update: {},
      });
      else await tx.conversationMute.deleteMany({ where: { memberId: member.id } });
    });
    res.json(createApiResponse(true, { muted }));
  } catch (error) { next(error); }
}
