import express from 'express';
import { getMediaAccess, requireUploadMembership, uploadMedia } from '../controllers/mediaController.js';
import { authenticate } from '../middleware/auth.js';
import { mediaUploadLimiter } from '../middleware/rateLimiter.js';
import { receiveUpload } from '../middleware/upload.js';

const router = express.Router();
router.use(authenticate);
router.post('/upload', mediaUploadLimiter, requireUploadMembership, receiveUpload, uploadMedia);
router.get('/:id/access', getMediaAccess);
export default router;
