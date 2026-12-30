import express from 'express';
import {
  createPrivateDraft, discardPrivateDraft, getPrivateAttachment, getPrivateDraft, requireDraftConversation, requirePrivateUploads,
} from '../controllers/privateUploadController.js';
import { uploadMedia } from '../controllers/mediaController.js';
import { authenticate } from '../middleware/auth.js';
import { mediaUploadLimiter } from '../middleware/rateLimiter.js';
import { upload } from '../middleware/upload.js';

const router = express.Router();

router.use(authenticate);

router.post('/upload', mediaUploadLimiter, upload.single('file'), uploadMedia);

router.post('/conversations/:conversationId/drafts', requirePrivateUploads, mediaUploadLimiter, requireDraftConversation, upload.single('file'), createPrivateDraft);
router.get('/drafts/:draftId/content', requirePrivateUploads, getPrivateDraft);
router.get('/attachments/:attachmentId/content', requirePrivateUploads, getPrivateAttachment);
router.delete('/drafts/:draftId', requirePrivateUploads, discardPrivateDraft);

export default router;
