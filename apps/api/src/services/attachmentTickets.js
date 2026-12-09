import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { BadRequestError } from '../utils/errors.js';

const audience = 'virexo-upload';
const issuer = 'virexo-media';
const key = createHmac('sha256', env.JWT_ACCESS_SECRET).update(issuer + ':v1').digest();
export const maxMessageAttachments = 4;
export const isProtectedAsset = (url) => typeof url === 'string' && url.startsWith('private:v1:');
export function createAttachmentTicket(attachment, userId, conversationId) {
  return jwt.sign({ attachment, conversationId }, key, {
    algorithm: 'HS256', audience, issuer, subject: userId, expiresIn: '30m',
  });
}
export function resolveAttachmentTickets(tickets, userId, conversationId) {
  if (!Array.isArray(tickets) || tickets.length > maxMessageAttachments) {
    throw new BadRequestError('You can attach up to four files per message', 'INVALID_ATTACHMENTS');
  }
  const seen = new Set();
  return tickets.map((entry) => {
    const ticket = entry?.ticket;
    if (typeof ticket !== 'string' || ticket.length > 2500) {
      throw new BadRequestError('Upload each attachment before sending it', 'ATTACHMENT_TICKET_REQUIRED');
    }
    let payload;
    try {
      payload = jwt.verify(ticket, key, {
        algorithms: ['HS256'], audience, issuer, subject: userId,
      });
    } catch {
      throw new BadRequestError('Attachment has expired. Upload it again.', 'ATTACHMENT_TICKET_INVALID');
    }
    const { attachment } = payload;
    if (payload.conversationId !== conversationId || !isProtectedAsset(attachment?.url) || seen.has(attachment.publicId)) {
      throw new BadRequestError('Attachment does not belong to this message', 'ATTACHMENT_TICKET_INVALID');
    }
    seen.add(attachment.publicId);
    return attachment;
  });
}
