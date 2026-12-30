import express from 'express';
import { closeCommunityPoll, createCommunityPoll, listCommunityPolls, requireCommunityPolls, voteCommunityPoll } from '../controllers/communityPollController.js';
import { acceptGroupInvite, issueGroupInvite, requireGroupInvites, revokeGroupInvite } from '../controllers/groupInviteController.js';
import { communityMutationLimiter, pollVoteLimiter, conversationPreferenceLimiter } from '../middleware/rateLimiter.js';
import { listConversationMedia } from '../controllers/conversationMediaController.js';
import { getConversationNotificationPreference, putConversationNotificationPreference } from '../controllers/conversationNotificationController.js';
import { getDraft, putDraft, requireDraftSync } from '../controllers/conversationDraftController.js';
import {
  createOrGetDirect,
  createGroup,
  listConversations,
  getConversationById,
  getDirectPresence,
  updateGroup,
  addMembers,
  removeMember,
  updateMemberRole,
  leaveGroup,
  transferOwnership,
} from '../controllers/conversationController.js';
import {
  createDirectRules,
  createGroupRules,
  updateGroupRules,
  addMembersRules,
  removeMemberRules,
  updateMemberRoleRules,
  transferOwnershipRules,
  listConversationsRules,
} from '../middleware/conversationValidators.js';
import { authenticate } from '../middleware/auth.js';

const router = express.Router();

// All conversation routes require authentication
router.use(authenticate);

// Direct & Group creation
router.post('/direct', createDirectRules, createOrGetDirect);
router.post('/group', createGroupRules, createGroup);

router.post('/invitations/accept', requireGroupInvites, communityMutationLimiter, acceptGroupInvite);
router.post('/:id/invitations', requireGroupInvites, communityMutationLimiter, issueGroupInvite);
router.delete('/:id/invitations/:inviteId', requireGroupInvites, communityMutationLimiter, revokeGroupInvite);

// List conversations with cursor pagination
router.get('/', listConversationsRules, listConversations);

// Conversation details & group management
router.get('/:id', getConversationById);
router.get('/:id/polls', requireCommunityPolls, listCommunityPolls);
router.post('/:id/polls', requireCommunityPolls, communityMutationLimiter, createCommunityPoll);
router.put('/:id/polls/:pollId/vote', requireCommunityPolls, pollVoteLimiter, voteCommunityPoll);
router.post('/:id/polls/:pollId/close', requireCommunityPolls, communityMutationLimiter, closeCommunityPoll);
router.get('/:id/presence', getDirectPresence);
router.get('/:id/media', listConversationMedia);
router.get('/:id/notification-preference', getConversationNotificationPreference);
router.put('/:id/notification-preference', conversationPreferenceLimiter, putConversationNotificationPreference);
router.get('/:id/draft', requireDraftSync, getDraft);
router.put('/:id/draft', requireDraftSync, putDraft);
router.patch('/:id', updateGroupRules, updateGroup);

// Member management
router.post('/:id/members', addMembersRules, addMembers);
router.delete('/:id/members/:userId', removeMemberRules, removeMember);
router.patch('/:id/members/:userId/role', updateMemberRoleRules, updateMemberRole);
// Replacing a role is idempotent; PUT supports clients without PATCH transport.
router.put('/:id/members/:userId/role', updateMemberRoleRules, updateMemberRole);

// Group lifecycle
router.post('/:id/leave', leaveGroup);
router.post('/:id/transfer-ownership', transferOwnershipRules, transferOwnership);

export default router;
