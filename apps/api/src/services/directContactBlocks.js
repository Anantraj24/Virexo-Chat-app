import { ForbiddenError } from '../utils/errors.js';

export const directPair = (first, second) => ({
  OR: [{ ownerId: first, peerId: second }, { ownerId: second, peerId: first }],
});

export async function hasDirectBlock(db, first, second) {
  return Boolean(await db.directContactBlock.findFirst({
    where: directPair(first, second), select: { ownerId: true },
  }));
}

export async function denyBlockedDirectPost(db, room, actorId) {
  if (room.type !== 'direct') return;
  const peers = await db.conversationMember.findMany({
    where: { conversationId: room.id, userId: { not: actorId } }, select: { userId: true }, take: 2,
  });
  if (peers.length !== 1 || await hasDirectBlock(db, actorId, peers[0].userId)) {
    throw new ForbiddenError('Direct communication is unavailable.', 'DIRECT_MESSAGE_RESTRICTED');
  }
}
