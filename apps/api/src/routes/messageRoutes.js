import express from 'express';
import { getCommunityThread } from '../controllers/threadController.js';
import { getSavedMessages, removeSavedMessage, requireSavedMessages, saveMessage } from '../controllers/savedMessagesController.js';
import {
  createMessage,
  getMessageHistory,
  markConversationRead,
  deleteMessage,
  editMessage,
  deleteMessageForEveryone,
  pinMessage,
  unpinMessage,
  addReaction,
  removeReaction,
  forwardMessage,
  getMessagesAround,
} from '../controllers/messageController.js';
import {
  createMessageRules,
  getMessageHistoryRules,
  deleteMessageRules,
  markReadRules,
  editMessageRules,
  deleteForEveryoneRules,
  pinMessageRules,
  unpinMessageRules,
  addReactionRules,
  removeReactionRules,
  forwardMessageRules,
  getMessagesAroundRules,
} from '../middleware/messageValidators.js';
import { authenticate } from '../middleware/auth.js';
import { messageWriteLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.use(authenticate);
router.get('/saved', requireSavedMessages, getSavedMessages);
router.put('/:id/save', requireSavedMessages, saveMessage);
router.delete('/:id/save', requireSavedMessages, removeSavedMessage);

router.post('/', messageWriteLimiter, createMessageRules, createMessage);

router.get('/conversation/:conversationId', getMessageHistoryRules, getMessageHistory);
router.get('/conversation/:conversationId/threads/:messageId', getCommunityThread);
router.get('/conversation/:conversationId/around/:messageId', getMessagesAroundRules, getMessagesAround);
router.post('/conversation/:conversationId/read', markReadRules, markConversationRead);

router.put('/:id', editMessageRules, editMessage);
router.delete('/:id', deleteMessageRules, deleteMessage);
router.delete('/:id/everyone', deleteForEveryoneRules, deleteMessageForEveryone);

router.post('/:id/pin', pinMessageRules, pinMessage);
router.delete('/:id/pin', unpinMessageRules, unpinMessage);

router.post('/:id/reactions', addReactionRules, addReaction);
router.delete('/:id/reactions', removeReactionRules, removeReaction);

router.post('/:id/forward', messageWriteLimiter, forwardMessageRules, forwardMessage);

export default router;