import express from 'express';
import {
  getProfile,
  updateProfile,
  updatePrivacy,
  updateNotifications,
  checkUsername,
  searchUsers,
  getUserById,
} from '../controllers/userController.js';
import {
  updateProfileRules,
  updatePrivacyRules,
  updateNotificationRules,
  checkUsernameRules,
  searchUsersRules,
} from '../middleware/userValidators.js';
import { authenticate } from '../middleware/auth.js';
import { getBlockedContacts, getOwnContactBlock, setOwnContactBlock } from '../controllers/directContactController.js';
import { authLimiter, contactBlockLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

// All routes require authentication
router.use(authenticate);

// Profile endpoints
router.get('/profile', getProfile);
router.patch('/profile', updateProfileRules, updateProfile);
router.patch('/privacy', updatePrivacyRules, updatePrivacy);
router.patch('/notifications', updateNotificationRules, updateNotifications);

// Search & check endpoints (rate limited)
router.get('/check-username', authLimiter, checkUsernameRules, checkUsername);
router.get('/search', authLimiter, searchUsersRules, searchUsers);

// Only the signed-in account's preferences; never expose incoming blocks.
router.get('/blocked', getBlockedContacts);
router.get('/:id/block', getOwnContactBlock);
router.put('/:id/block', contactBlockLimiter, setOwnContactBlock);

// Public profile lookup by ID or username
router.get('/:id', getUserById);

export default router;
