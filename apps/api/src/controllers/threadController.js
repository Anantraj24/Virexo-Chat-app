import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const unavailable = () => new NotFoundError('Thread not found.', 'THREAD_NOT_FOUND');
const description = {
  id: true, content: true, isDeleted: true, isEdited: true, createdAt: true,
  sender: { select: { id: true, username: true, displayName: true } },
  _count: { select: { attachments: true } },
};
const redact = ({ _count, isDeleted, content, ...rest }) => ({
  ...rest, isDeleted, content: isDeleted ? '' : content, attachmentCount: isDeleted ? 0 : _count.attachments,
});

export async function getCommunityThread(req, res, next) {
  try {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!env.COMMUNITIES_ENABLED) throw unavailable();
    const { conversationId, messageId } = req.params;
    if (![conversationId, messageId].every((value) => idPattern.test(value))) throw unavailable();
    const { after, afterId } = req.query;
    const hasCursor = after != null || afterId != null;
    if (hasCursor && (
      typeof after !== 'string' || !datePattern.test(after) || !Number.isFinite(Date.parse(after))
      || typeof afterId !== 'string' || !idPattern.test(afterId)
    )) throw new BadRequestError('Invalid thread page.', 'INVALID_THREAD_CURSOR');
    const cursor = hasCursor ? new Date(after) : null;
    const limit = 25;
    const view = await prisma.$transaction(async (tx) => {
      const [member] = await tx.$queryRaw`
        SELECT m.id FROM "ConversationMember" m
        JOIN "Conversation" c ON c.id = m."conversationId"
        WHERE m."conversationId" = ${conversationId} AND m."userId" = ${req.user.id} AND c."communityId" IS NOT NULL
        FOR KEY SHARE OF m
      `;
      if (!member) throw unavailable();
      const root = await tx.message.findFirst({ where: { id: messageId, conversationId }, select: description });
      if (!root) throw unavailable();
      const items = await tx.message.findMany({
        where: {
          conversationId, replyToId: messageId,
          ...(cursor && { OR: [{ createdAt: { gt: cursor } }, { createdAt: cursor, id: { gt: afterId } }] }),
        },
        select: description,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });
      const page = items.slice(0, limit);
      const boundary = items.length > limit ? page.at(-1) : null;
      return {
        root: redact(root), replies: page.map(redact),
        next: boundary ? { after: boundary.createdAt.toISOString(), afterId: boundary.id } : null,
      };
    });
    res.json(createApiResponse(true, view));
  } catch (error) { next(error); }
}
