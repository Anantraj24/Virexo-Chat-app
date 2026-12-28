import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { privateMediaEnabled, privateStorageReadyFilter } from '../services/privateAttachmentService.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const opaqueId = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/i.test(value);
const types = new Set(['image', 'video', 'audio', 'document']);

export async function listConversationMedia(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const unavailable = () => new NotFoundError('Conversation media not found.', 'CONVERSATION_MEDIA_NOT_FOUND');
    if (!privateMediaEnabled()) throw unavailable();
    const { id } = req.params;
    const { cursor, before, type } = req.query;
    const boundary = typeof before === 'string' && before.length === 24 ? new Date(before) : null;
    const paginated = cursor !== undefined || before !== undefined;
    const limit = req.query.limit === undefined ? 24 : Number(req.query.limit);
    if (!opaqueId(id) || (paginated && (!opaqueId(cursor) || !boundary || !Number.isFinite(+boundary) || boundary.toISOString() !== before)) || (type != null && !types.has(type))
      || typeof req.query.limit === 'object' || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new BadRequestError('Invalid shared media filters.');
    }
    const userId = req.user.id;
    const membership = { some: { userId } };
    const results = await prisma.$transaction(async (db) => {
      if (!await db.conversation.count({ where: { id, members: membership } })) {
        throw unavailable();
      }
      return db.attachment.findMany({
        where: {
          message: { conversationId: id, isDeleted: false, conversation: { members: membership } },
          privateLink: { is: { draft: privateStorageReadyFilter() } },
          ...(paginated ? { OR: [
            { message: { createdAt: { lt: boundary } } },
            { message: { createdAt: boundary }, id: { lt: cursor } },
          ] } : {}),
          ...(type ? { type } : {}),
        },
        orderBy: [{ message: { createdAt: 'desc' } }, { id: 'desc' }],
        select: { id: true, messageId: true, type: true, filename: true, size: true, message: { select: { createdAt: true } } },
        take: limit + 1,
      });
    });
    const files = results.slice(0, limit);
    res.json(createApiResponse(true, {
      files: files.map(({ message, ...file }) => ({
        ...file, createdAt: message.createdAt, url: `/api/v1/media/attachments/${file.id}/content`,
      })),
      nextPage: results.length > limit
        ? { cursor: files.at(-1).id, before: files.at(-1).message.createdAt.toISOString() } : null,
    }));
  } catch (error) {
    next(error);
  }
}
