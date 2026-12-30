import { randomBytes } from 'node:crypto';
import prisma from '../config/prisma.js';
import { withAccountSessionLock } from './refreshSessionService.js';
import { comparePassword, hashPassword } from '../utils/token.js';
import { AppError, UnauthorizedError } from '../utils/errors.js';

const denied = () => new UnauthorizedError('Confirm your current password in an active login session.', 'ACCOUNT_CLOSURE_REAUTH_REQUIRED');

export async function closeOwnAccount({ userId, familyId, password }) {
  if (!familyId) throw denied();
  const before = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true, accountStatus: true } });
  if (before?.accountStatus !== 'active' || !await comparePassword(password, before.passwordHash)) throw denied();
  const tombstone = `closed_${randomBytes(11).toString('hex')}`;
  const passwordHash = await hashPassword(randomBytes(32).toString('base64url'));
  const done = await withAccountSessionLock(userId, async tx => {
    const current = await tx.user.findUnique({ where: { id: userId },
      select: { passwordHash: true, accountStatus: true, role: true } });
    if (!current || current.accountStatus !== 'active' || before.passwordHash !== current.passwordHash) throw denied();
    const session = await tx.refreshToken.findFirst({ where: { userId, familyId, expiresAt: { gt: new Date() } }, select: { id: true } });
    if (!session) throw denied();
    // Community bans lock the community membership before channel memberships.
    await tx.$queryRaw`SELECT "communityId" FROM "CommunitySpaceMember" WHERE "userId" = ${userId} ORDER BY "communityId" FOR UPDATE`;
    // Owner promotions in existing groups lock these same membership rows.
    await tx.$queryRaw`SELECT id FROM "ConversationMember" WHERE "userId" = ${userId} ORDER BY "conversationId" FOR UPDATE`;
    if (current.role !== 'user' ||
      await tx.communitySpaceMember.findFirst({ where: { userId, role: 'owner' }, select: { userId: true } }) ||
      await tx.conversationMember.findFirst({ where: { userId, role: 'owner' }, select: { id: true } })) {
      throw new AppError('Resolve account administration or group and community ownership before closing your account.', 409, 'ACCOUNT_CLOSURE_OWNERSHIP');
    }

    const now = new Date();
    await tx.user.update({ where: { id: userId }, data: {
      username: tombstone, email: `${tombstone}@account.invalid`, displayName: 'Closed account',
      passwordHash, avatarUrl: '', avatarPublicId: '', bio: '', status: 'offline', lastSeen: new Date(0),
      accountStatus: 'closed', isEmailVerified: false, emailVerificationToken: null,
      emailVerificationExpires: null, lastVerificationSentAt: null, passwordResetToken: null,
      passwordResetExpires: null, privacySettings: { showOnlineStatus: false, showLastSeen: false,
        readReceipts: 'nobody', allowDirectMessages: 'none' }, notificationSettings: {},
    } });
    await tx.refreshToken.deleteMany({ where: { userId } });
    await tx.pushDevice.deleteMany({ where: { userId } });
    await tx.webPushSubscription.deleteMany({ where: { userId } });
    await tx.googleIdentityChallenge.deleteMany({ where: { userId } });
    await tx.googleIdentity.deleteMany({ where: { userId } });
    await tx.emailLoginChallenge.deleteMany({ where: { userId } });
    await tx.savedMessage.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { recipientId: userId } });
    await tx.directContactBlock.deleteMany({ where: { OR: [{ ownerId: userId }, { peerId: userId }] } });
    await tx.groupInvite.deleteMany({ where: { OR: [{ inviterId: userId }, { recipientId: userId }] } });
    await tx.communityInvite.deleteMany({ where: { OR: [{ issuerId: userId }, { recipientId: userId }] } });

    const membership = { member: { userId } };
    await tx.conversationDraft.deleteMany({ where: membership });
    await tx.conversationMute.deleteMany({ where: membership });
    await tx.communitySpaceMember.deleteMany({ where: { userId } });
    // Preserve direct peer history and the two-member routing invariant.
    await tx.conversationMember.deleteMany({ where: { userId, conversation: { type: { not: 'direct' } } } });
    await tx.directCall.updateMany({
      where: { state: { in: ['ringing', 'active'] }, OR: [{ callerId: userId }, { calleeId: userId }] },
      data: { state: 'ended', endedAt: now, reason: 'hangup' },
    });
    // The database deletion trigger queues private-cloud cleanup; never contact a provider here.
    await tx.privateUpload.deleteMany({ where: { ownerId: userId, claimedAt: null, attachmentLink: null } });
    return true;
  });
  if (!done) throw denied();
}
