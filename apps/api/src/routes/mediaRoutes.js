import express from 'express';
import {
  createPrivateDraft, discardPrivateDraft, getPrivateAttachment, getPrivateDraft, requireDraftConversation, requireLocalPrivateUploads,
} from '../controllers/privateUploadController.js';
import { uploadMedia } from '../controllers/mediaController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';
import { upload } from '../middleware/upload.js';

const router = express.Router();

router.use(authenticate);

router.post('/upload', authLimiter, upload.single('file'), uploadMedia);

router.post('/conversations/:conversationId/drafts', requireLocalPrivateUploads, authLimiter, requireDraftConversation, upload.single('file'), createPrivateDraft);
router.get('/drafts/:draftId/content', requireLocalPrivateUploads, getPrivateDraft);
router.get('/attachments/:attachmentId/content', requireLocalPrivateUploads, getPrivateAttachment);
router.delete('/drafts/:draftId', requireLocalPrivateUploads, discardPrivateDraft);

export default router;
