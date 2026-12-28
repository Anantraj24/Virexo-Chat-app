import express from 'express';
import { createCommunity, getCommunity, joinPublicCommunity, listCommunities, requireCommunities } from '../controllers/communityController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();
router.use(authenticate, requireCommunities);
router.get('/', listCommunities);
router.post('/', authLimiter, createCommunity);
router.get('/:id', getCommunity);
router.post('/:id/join', authLimiter, joinPublicCommunity);
export default router;
