import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { BadRequestError } from '../utils/errors.js';
import { cloudPrivateMediaEnabled } from './privateMediaProvider.js';

export const localPrivateMediaEnabled = () => env.PRIVATE_MEDIA_LOCAL_ENABLED && (env.isTest || env.isDevelopment);
export const privateMediaEnabled = () => cloudPrivateMediaEnabled() || localPrivateMediaEnabled();

export const privateStorageReadyFilter = () => cloudPrivateMediaEnabled()
  ? { OR: [{ cloudKey: null }, { cloudFormat: { not: null } }] }
  : { cloudKey: null };
const linkPrefix = '/api/v1/media/attachments/';
export const isPrivateAttachment = (attachment) => attachment.url?.startsWith(linkPrefix) === true;

export async function claimPrivateDrafts(tx, { attachments, ownerId, conversationId, now, idempotencyKey }) {
  if (!attachments.length) return [];
  if (!idempotencyKey) throw new BadRequestError('Private attachments require a send key.', 'PRIVATE_SEND_KEY_REQUIRED');
  const ids = attachments.map((entry) => entry?.draftId);
  if (ids.length > 3 || ids.some((id) => typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(id))
      || new Set(ids).size !== ids.length) {
    throw new BadRequestError('Provide up to three distinct private draft IDs.', 'INVALID_PRIVATE_DRAFTS');
  }
  const available = {
    id: { in: ids }, ownerId, conversationId, claimedAt: null, expiresAt: { gt: now },
    ...privateStorageReadyFilter(),
  };
  const updated = await tx.privateUpload.updateMany({ where: available, data: { claimedAt: now } });
  if (updated.count !== ids.length) {
    throw new BadRequestError('One or more upload drafts are unavailable for this conversation.', 'PRIVATE_DRAFT_UNAVAILABLE');
  }
  const drafts = await tx.privateUpload.findMany({
    where: { id: { in: ids } }, select: { id: true, type: true, filename: true, size: true },
  });
  const byId = new Map(drafts.map((draft) => [draft.id, draft]));
  return ids.map((draftId) => {
    const id = randomUUID();
    const draft = byId.get(draftId);
    return {
      id, url: `${linkPrefix}${id}/content`, type: draft.type,
      filename: draft.filename, size: draft.size,
      privateLink: { create: { draft: { connect: { id: draftId } } } },
    };
  });
}
