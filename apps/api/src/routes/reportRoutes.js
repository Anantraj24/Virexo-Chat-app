import express from 'express';
import { createReport, listOwnReports } from '../controllers/reportController.js';
import { authenticate } from '../middleware/auth.js';
import { reportMutationLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.use(authenticate);

router.get('/', listOwnReports);
router.post('/', reportMutationLimiter, createReport);

export default router;
