import { createApiResponse } from '@virexo/shared';
import { privateMediaEnabled, privateStorageReadyFilter } from '../services/privateAttachmentService.js';
import { getPrivateCloudProvider } from '../services/privateMediaProvider.js';
import { publishPrivateStorage, readPrivateStorage, reservePrivateStorage, storageFields } from '../services/privateMediaStorage.js';
import prisma from '../config/prisma.js';
import { classifyMedia } from '../services/mediaSignatures.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const DRAFT_TTL_MS = 30 * 60 * 1000;
const MAX_PENDING_DRAFTS = 3;
const publicFields = { id: true, conversationId: true, filename: true, type: true, size: true, expiresAt: true };

export function requirePrivateUploads(_req, res, next) {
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
    const cloud = getPrivateCloudProvider();
    const storage = reservePrivateStorage(cloud, format.resourceType, buffer);
    const draft = await prisma.$transaction(async (tx) => {
      // Serialize the per-account draft budget without blocking message foreign-key
      // key-share reads. Message writes lock the room before referencing the user.
      const activeUser = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${ownerId} AND "accountStatus" = 'active' FOR NO KEY UPDATE`;
      if (!activeUser.length) throw new NotFoundError('This account is not available.', 'USER_NOT_FOUND');
      const member = await tx.conversationMember.findUnique({
        where: { userId_conversationId: { userId: ownerId, conversationId } },
        select: { id: true },
      });
      if (!member) throw new ForbiddenError('This conversation is not available.', 'NOT_A_MEMBER');

      const now = new Date();
      await tx.privateUpload.deleteMany({
        where: {
          ownerId, claimedAt: null, expiresAt: { lte: now },
          ...(!cloud && { cloudKey: null }),
        },
      });
      if (await tx.privateUpload.count({ where: { ownerId, claimedAt: null } }) >= MAX_PENDING_DRAFTS) {
        throw new BadRequestError('Too many pending files. Remove one before uploading again.', 'PRIVATE_UPLOAD_LIMIT');
      }
      return tx.privateUpload.create({
        data: {
          ownerId, conversationId, filename: normalizedFilename(originalname), mimeType: mimetype,
          type: format.attachmentType, size, ...storage, expiresAt: new Date(now.getTime() + DRAFT_TTL_MS),
        },
        select: publicFields,
      });
    }, { isolationLevel: 'ReadCommitted' });
    await publishPrivateStorage(draft, { ...storage, ownerId }, cloud, buffer);
    res.status(201).json(createApiResponse(true, { draft }));
  } catch (error) {
    next(error);
  }
}

export async function getPrivateDraft(req, res, next) {
  try {
    const ownerId = req.user.id;
    const query = () => ({
      id: req.params.draftId, ownerId, claimedAt: null, expiresAt: { gt: new Date() },
      ...privateStorageReadyFilter(),
      conversation: { members: { some: { userId: ownerId } } },
    });
    const draft = await prisma.privateUpload.findFirst({
      where: query(), select: { filename: true, mimeType: true, ...storageFields },
    });
    const notFound = () => new NotFoundError('This upload is not available.', 'PRIVATE_UPLOAD_NOT_FOUND');
    if (!draft) throw notFound();
    await sendPrivateBytes(res, draft, async () => {
      if (!await prisma.privateUpload.count({ where: query() })) throw notFound();
    });
  } catch (error) {
    next(error);
  }
}

export async function discardPrivateDraft(req, res, next) {
  try {
    const { count } = await prisma.privateUpload.deleteMany({
      where: { id: req.params.draftId, ownerId: req.user.id, claimedAt: null, ...privateStorageReadyFilter() },
    });
    if (count !== 1) throw new NotFoundError('This upload is not available.', 'PRIVATE_UPLOAD_NOT_FOUND');
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}


async function sendPrivateBytes(res, file, ensureStillAuthorized) {
  const bytes = await readPrivateStorage(file, getPrivateCloudProvider());
  if (file.cloudKey) await ensureStillAuthorized();
  res.attachment(file.filename);
  res.type(file.mimeType);
  res.setHeader('Content-Length', file.size);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(bytes);
}

export async function getPrivateAttachment(req, res, next) {
  try {
    const where = {
      attachmentId: req.params.attachmentId,
      draft: privateStorageReadyFilter(),
      attachment: {
        message: { isDeleted: false, conversation: { members: { some: { userId: req.user.id } } } },
      },
    };
    const link = await prisma.privateAttachmentLink.findFirst({
      where, select: { draft: { select: { filename: true, mimeType: true, ...storageFields } } },
    });
    const notFound = () => new NotFoundError('This attachment is not available.', 'PRIVATE_ATTACHMENT_NOT_FOUND');
    if (!link) throw notFound();
    await sendPrivateBytes(res, link.draft, async () => {
      if (!await prisma.privateAttachmentLink.count({ where })) throw notFound();
    });
  } catch (error) {
    next(error);
  }
}
