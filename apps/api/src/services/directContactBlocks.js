import { ForbiddenError } from '../utils/errors.js';

export const directPair = (first, second) => ({
  OR: [{ ownerId: first, peerId: second }, { ownerId: second, peerId: first }],
});

export async function hasDirectBlock(db, first, second) {
  return Boolean(await db.directContactBlock.findFirst({
    where: directPair(first, second), select: { ownerId: true },
  }));
}

// Direct membership is immutable. Lock the receiving account before the room so
// a send cannot use the peer's stale pre-closure profile during a concurrent close.
export async function lockDirectRecipient(db, conversationId, actorId) {
  const [room] = await db.$queryRaw`
    SELECT c.type FROM "Conversation" c
    JOIN "ConversationMember" m ON m."conversationId" = c.id AND m."userId" = ${actorId}
    WHERE c.id = ${conversationId}
  `;
  if (room?.type !== 'direct') return;
  const peers = await db.$queryRaw`
    SELECT u.id FROM "User" u JOIN "ConversationMember" m ON m."userId" = u.id
    WHERE m."conversationId" = ${conversationId} AND u.id != ${actorId}
      AND u."accountStatus" != 'closed'
    FOR KEY SHARE OF u
  `;
  if (peers.length !== 1) throw new ForbiddenError('Direct communication is unavailable.', 'DIRECT_MESSAGE_RESTRICTED');
}

export async function denyBlockedDirectPost(db, room, actorId) {
  if (room.type !== 'direct') return;
  const peers = await db.conversationMember.findMany({
    where: { conversationId: room.id, userId: { not: actorId } }, select: { userId: true, user: { select: { accountStatus: true } } }, take: 2,
  });
  if (peers.length !== 1 || peers[0].user.accountStatus === 'closed' || await hasDirectBlock(db, actorId, peers[0].userId)) {
    throw new ForbiddenError('Direct communication is unavailable.', 'DIRECT_MESSAGE_RESTRICTED');
  }
}
