import { createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

export function requireSavedMessages(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.SAVED_MESSAGES_ENABLED) return next(new NotFoundError('Saved messages are unavailable.', 'SAVED_MESSAGES_UNAVAILABLE'));
  next();
}

const visible = (userId) => ({
  isDeleted: false,
  conversation: { members: { some: { userId } } },
});
const safeMessage = {
  id: true, content: true, conversationId: true, createdAt: true,
  conversation: { select: { type: true } },
  sender: { select: { id: true, username: true, displayName: true } },
};
const unavailable = () => new NotFoundError('Message is not available.', 'MESSAGE_NOT_FOUND');

function boundary(query) {
  const { cursor, cursorId } = query;
  if (cursor == null && cursorId == null) return {};
  if (typeof cursor !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(cursor)
    || typeof cursorId !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(cursorId)) throw new BadRequestError('Invalid saved message cursor.');
  const time = new Date(cursor);
  if (Number.isNaN(time.valueOf()) || time.toISOString() !== cursor) throw new BadRequestError('Invalid saved message cursor.');
  return { OR: [{ createdAt: { lt: time } }, { createdAt: time, messageId: { lt: cursorId } }] };
}

export async function getSavedMessages(req, res, next) {
  try {
    const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
    if (typeof req.query.limit === 'object' || !Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new BadRequestError('Use a saved message limit from 1 to 50.');
    }
    const userId = req.user.id;
    const rows = await prisma.savedMessage.findMany({
      where: { userId, message: visible(userId), ...boundary(req.query) },
      orderBy: [{ createdAt: 'desc' }, { messageId: 'desc' }],
      select: { messageId: true, createdAt: true, message: { select: safeMessage } },
      take: limit + 1,
    });
    const more = rows.length > limit;
    const entries = rows.slice(0, limit);
    const last = more ? entries.at(-1) : null;
    res.json(createApiResponse(true, {
      saved: entries.map(({ createdAt, message }) => ({ savedAt: createdAt, message })),
      pagination: { hasNextPage: more, nextCursor: last?.createdAt.toISOString() ?? null, nextCursorId: last?.messageId ?? null },
    }));
  } catch (error) { next(error); }
}

export async function saveMessage(req, res, next) {
  try {
    const userId = req.user.id;
    const messageId = req.params.id;
    const saved = await prisma.$transaction(async (tx) => {
      const message = await tx.message.findFirst({ where: { id: messageId, ...visible(userId) }, select: { id: true } });
      if (!message) throw unavailable();
      await tx.savedMessage.createMany({ data: [{ userId, messageId }], skipDuplicates: true });
      return tx.savedMessage.findUniqueOrThrow({
        where: { userId_messageId: { userId, messageId } },
        select: { createdAt: true },
      });
    });
    res.json(createApiResponse(true, { saved: true, savedAt: saved.createdAt }));
  } catch (error) { next(error); }
}

export async function removeSavedMessage(req, res, next) {
  try {
    await prisma.savedMessage.deleteMany({ where: { userId: req.user.id, messageId: req.params.id } });
    res.status(204).end();
  } catch (error) { next(error); }
}
