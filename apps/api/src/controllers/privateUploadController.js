import { createApiResponse } from '@virexo/shared';
import { privateMediaEnabled } from '../services/privateAttachmentService.js';
import prisma from '../config/prisma.js';
import { classifyMedia } from '../services/mediaSignatures.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const DRAFT_TTL_MS = 30 * 60 * 1000;
const MAX_PENDING_DRAFTS = 3;
const publicFields = { id: true, conversationId: true, filename: true, type: true, size: true, expiresAt: true };

export function requireLocalPrivateUploads(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!privateMediaEnabled()) {
    return next(new NotFoundError('Private uploads are not available.', 'PRIVATE_UPLOAD_UNAVAILABLE'));
  }
  next();
}

function normalizedFilename(value) {
  const leaf = value.split(/[\\/]/).at(-1);
  return [...leaf].filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join('').replace(/\p{Cf}/gu, '').trim().slice(0, 160) || 'attachment';
}

export async function requireDraftConversation(req, _res, next) {
  try {
    const member = await prisma.conversationMember.findUnique({
      where: { userId_conversationId: { userId: req.user.id, conversationId: req.params.conversationId } },
      select: { id: true },
    });
    if (!member) throw new ForbiddenError('This conversation is not available.', 'NOT_A_MEMBER');
    next();
  } catch (error) {
    next(error);
  }
}

export async function createPrivateDraft(req, res, next) {
  try {
    if (!req.file) throw new BadRequestError('No file uploaded');
    const { buffer, mimetype, originalname, size } = req.file;
    const format = classifyMedia(buffer, mimetype);
    if (!format) throw new BadRequestError('File content does not match its declared type.', 'MEDIA_CONTENT_MISMATCH');

    const ownerId = req.user.id;
    const { conversationId } = req.params;
    const draft = await prisma.$transaction(async (tx) => {
      const activeUser = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR UPDATE`;
      if (!activeUser.length) throw new NotFoundError('This account is not available.', 'USER_NOT_FOUND');
      const member = await tx.conversationMember.findUnique({
        where: { userId_conversationId: { userId: ownerId, conversationId } },
        select: { id: true },
      });
      if (!member) throw new ForbiddenError('This conversation is not available.', 'NOT_A_MEMBER');

      const now = new Date();
      await tx.privateUpload.deleteMany({ where: { ownerId, cloudKey: null, claimedAt: null, expiresAt: { lte: now } } });
      if (await tx.privateUpload.count({ where: { ownerId, claimedAt: null } }) >= MAX_PENDING_DRAFTS) {
        throw new BadRequestError('Too many pending files. Remove one before uploading again.', 'PRIVATE_UPLOAD_LIMIT');
      }
      return tx.privateUpload.create({
        data: {
          ownerId, conversationId, filename: normalizedFilename(originalname), mimeType: mimetype,
          type: format.attachmentType, size, data: buffer, expiresAt: new Date(now.getTime() + DRAFT_TTL_MS),
        },
        select: publicFields,
      });
    }, { isolationLevel: 'ReadCommitted' });
    res.status(201).json(createApiResponse(true, { draft }));
  } catch (error) {
    next(error);
  }
}

export async function getPrivateDraft(req, res, next) {
  try {
    const ownerId = req.user.id;
    const draft = await prisma.privateUpload.findFirst({
      where: {
        id: req.params.draftId, ownerId, claimedAt: null, expiresAt: { gt: new Date() },
        cloudKey: null,
        conversation: { members: { some: { userId: ownerId } } },
      },
      select: { filename: true, mimeType: true, size: true, data: true },
    });
    if (!draft) throw new NotFoundError('This upload is not available.', 'PRIVATE_UPLOAD_NOT_FOUND');

    sendPrivateBytes(res, draft);
  } catch (error) {
    next(error);
  }
}

export async function discardPrivateDraft(req, res, next) {
  try {
    const { count } = await prisma.privateUpload.deleteMany({
      where: { id: req.params.draftId, ownerId: req.user.id, claimedAt: null, cloudKey: null },
    });
    if (count !== 1) throw new NotFoundError('This upload is not available.', 'PRIVATE_UPLOAD_NOT_FOUND');
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}


function sendPrivateBytes(res, file) {
  res.attachment(file.filename);
  res.type(file.mimeType);
  res.setHeader('Content-Length', file.size);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(Buffer.from(file.data));
}

export async function getPrivateAttachment(req, res, next) {
  try {
    const link = await prisma.privateAttachmentLink.findFirst({
      where: {
        attachmentId: req.params.attachmentId,
        draft: { cloudKey: null },
        attachment: {
          message: { isDeleted: false, conversation: { members: { some: { userId: req.user.id } } } },
        },
      },
      select: { draft: { select: { filename: true, mimeType: true, size: true, data: true } } },
    });
    if (!link) throw new NotFoundError('This attachment is not available.', 'PRIVATE_ATTACHMENT_NOT_FOUND');
    sendPrivateBytes(res, link.draft);
  } catch (error) {
    next(error);
  }
}
