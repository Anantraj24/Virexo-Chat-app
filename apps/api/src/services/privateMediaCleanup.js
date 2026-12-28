import { privateMediaEnabled } from './privateAttachmentService.js';

export async function deleteMessageAttachments(tx, messageId) {
  const links = privateMediaEnabled()
    ? await tx.privateAttachmentLink.findMany({
      where: { attachment: { messageId } },
      select: { draftId: true },
    })
    : [];
  await tx.attachment.deleteMany({ where: { messageId } });
  if (links.length) {
    await tx.privateUpload.deleteMany({
      where: { id: { in: links.map(({ draftId }) => draftId) }, attachmentLink: null },
    });
  }
}

async function pruneUnusedPrivateUploads(prisma, cloudKey, { apply = false, now = new Date() } = {}) {
  const eligible = {
    cloudKey,
    attachmentLink: null,
    OR: [{ expiresAt: { lte: now }, claimedAt: null }, { claimedAt: { not: null } }],
  };
  const candidates = await prisma.privateUpload.findMany({
    where: eligible,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
    take: 100,
  });
  if (!apply || !candidates.length) return { eligible: candidates.length, deleted: 0 };
  const { count } = await prisma.privateUpload.deleteMany({
    where: { ...eligible, id: { in: candidates.map(({ id }) => id) } },
  });
  return { eligible: candidates.length, deleted: count };
}

export function pruneLocalPrivateUploads(prisma, options) {
  return pruneUnusedPrivateUploads(prisma, null, options);
}

export function pruneCloudPrivateUploads(prisma, options) {
  return pruneUnusedPrivateUploads(prisma, { not: null }, options);
}
