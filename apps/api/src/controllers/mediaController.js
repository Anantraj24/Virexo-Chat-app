import { uploadStream, makePrivateDownloadUrl } from '../services/cloudinary.js';
import { createAttachmentTicket, isProtectedAsset } from '../services/attachmentTickets.js';
import { identifyUpload, normalizeFilename } from '../services/chatFileTypes.js';
import { createApiResponse } from '@virexo/shared';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors.js';
import prisma from '../config/prisma.js';

export async function requireUploadMembership(req, _res, next) {
  try {
    const conversationId = req.query.conversationId;
    if (typeof conversationId !== 'string' || !conversationId || conversationId.length > 100) {
      throw new BadRequestError('Conversation ID is required');
    }
    const member = await prisma.conversationMember.findUnique({
      where: { userId_conversationId: { userId: req.user.id, conversationId } },
      select: { userId: true },
    });
    if (!member) throw new NotFoundError('Conversation not found');
    req.chatConversationId = conversationId;
    next();
  } catch (error) { next(error); }
}

export async function uploadMedia(req, res, next) {
  try {
    if (!req.file) throw new BadRequestError('No file uploaded');
    const { mimetype, originalname, size, buffer } = req.file;
    const kind = identifyUpload(mimetype, buffer);
    if (!kind) throw new BadRequestError('The file does not match a supported file type', 'FILE_TYPE_MISMATCH');

    const result = await uploadStream(buffer, kind.resourceType);
    const format = result.format;
    if (!result.public_id || typeof format !== 'string' || !/^[a-z0-9]{2,8}$/i.test(format)) {
      throw new AppError('The storage provider could not process this file', 502, 'MEDIA_UPLOAD_FAILED');
    }
    const attachment = {
      url: `private:v1:${kind.resourceType}:${format}`,
      publicId: result.public_id,
      type: kind.type,
      filename: normalizeFilename(originalname),
      size,
      duration: result.duration ? Math.ceil(result.duration) : null,
      width: result.width || null,
      height: result.height || null,
    };
    const ticket = createAttachmentTicket(attachment, req.user.id, req.chatConversationId);
    const { filename, type } = attachment;
    res.set('Cache-Control', 'no-store').status(201).json(
      createApiResponse(true, { attachment: { filename, type, size, ticket } }),
    );
  } catch (error) { next(error); }
}

export async function getMediaAccess(req, res, next) {
  try {
    const attachment = await prisma.attachment.findFirst({
      where: {
        id: req.params.id,
        message: { isDeleted: false, conversation: { members: { some: { userId: req.user.id } } } },
      },
    });
    if (!attachment || !isProtectedAsset(attachment.url)) throw new NotFoundError('Attachment not found');
    const [,,, format] = attachment.url.split(':');
    const resourceType = attachment.url.split(':')[2];
    if (!['image','video'].includes(resourceType) || !/^[a-z0-9]{2,8}$/i.test(format)) {
      throw new NotFoundError('Attachment not found');
    }
    const { url, expiresAt } = makePrivateDownloadUrl(attachment.publicId, format, resourceType, attachment.type === 'document');
    res.set('Cache-Control', 'private, no-store').json(createApiResponse(true, { url, expiresAt }));
  } catch (error) { next(error); }
}
