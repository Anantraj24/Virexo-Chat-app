import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createApiResponse } from '@virexo/shared';
import { authenticate } from '../middleware/auth.js';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { rateLimitStore } from '../config/rateLimitRedis.js';
import { AppError, BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { notifyCallChanged } from '../socket/callSignalHandler.js';
import { getCallIceConfig } from '../services/calls/turnCredentials.js';
import { getIO } from '../socket/socketServer.js';
import { createDirectCallService } from '../services/calls/directCallService.js';
import { queueCallWake, checkIncomingWake } from '../services/push/callWakeQueue.js';

const router = express.Router();
const calls = createDirectCallService(prisma);
const validId = (value) => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/i.test(value);
function announce(call) {
  let io;
  try { io = getIO(); } catch { return; } // API-only processes don't deliver sockets.
  notifyCallChanged(io, call);
}

const unavailable = () => new NotFoundError('Call unavailable.', 'CALL_UNAVAILABLE');
const actor = (req) => ({ userId: req.user.id, deviceId: req.sessionFamilyId });
const limitIceRequests = rateLimit({
  store: rateLimitStore('call-ice'),
  passOnStoreError: false,
  windowMs: 60_000,
  limit: 8,
  keyGenerator: (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (_req, _res, next) => next(new AppError('Wait briefly before reconnecting the call.', 429, 'CALL_ICE_RATE_LIMIT')),
});

router.use(authenticate, (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.DIRECT_CALLS_ENABLED) return next(unavailable());
  if (!req.sessionFamilyId) return next(new UnauthorizedError('Sign in again to use calls.', 'CALL_SESSION_REQUIRED'));
  next();
});

function sendResult(res, result, initialStatus = 200) {
  if (result.ok) return res.status(initialStatus).json(createApiResponse(true, { call: result.call }));
  if (result.code === 'CALL_UNAVAILABLE') throw unavailable();
  if (result.code === 'CALL_RATE_LIMIT') throw new AppError('Wait briefly before calling again.', 429, result.code);
  if (result.code === 'CALL_TRANSITION_DENIED') throw new AppError('That action is not available in this session.', 403, result.code);
  throw new AppError('The call is busy or has ended.', 409, result.code);
}

router.post('/', async (req, res, next) => {
  try {
    const { conversationId, kind } = req.body ?? {};
    if (!validId(conversationId) || !['audio', 'video'].includes(kind)) {
      throw new BadRequestError('Choose a direct conversation and call type.', 'INVALID_CALL');
    }
    const result = await calls.start({ conversationId, kind, actor: actor(req) });
    if (result.ok) {
      announce(result.call);
      await queueCallWake(prisma, result.call).catch(() => { console.warn('Call wake queue unavailable.'); });
    }
    sendResult(res, result, 201);
  } catch (error) { next(error); }
});

router.get('/incoming-wake', async (req, res, next) => {
  try {
    const { platform } = req.query;
    if (!['android', 'browser'].includes(platform)) throw new BadRequestError('Invalid wake platform.', 'INVALID_WAKE_PLATFORM');
    res.json(createApiResponse(true, await checkIncomingWake(prisma, { userId: req.user.id, familyId: req.sessionFamilyId, platform })));
  } catch (error) { next(error); }
});

router.get('/active', async (req, res, next) => {
  try {
    const call = await calls.getOpen(actor(req));
    res.json(createApiResponse(true, { call }));
  } catch (error) { next(error); }
});

router.get('/history', async (req, res, next) => {
  try {
    const { before, limit: rawLimit = '20' } = req.query;
    if ((before !== undefined && !validId(before))
      || typeof rawLimit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(rawLimit)) {
      throw new BadRequestError('Invalid call history page.', 'INVALID_CALL_HISTORY');
    }
    const page = await calls.history({ actor: actor(req), before: before ?? null, limit: Number(rawLimit) });
    if (!page) throw unavailable();
    res.json(createApiResponse(true, page));
  } catch (error) { next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) throw unavailable();
    sendResult(res, await calls.get({ callId: req.params.id, actor: actor(req) }));
  } catch (error) { next(error); }
});

router.get('/:id/ice', limitIceRequests, async (req, res, next) => {
  try {
    if (!validId(req.params.id)) throw unavailable();
    const result = await calls.get({ callId: req.params.id, actor: actor(req) });
    if (!result.ok || result.call.state !== 'active' || !result.call.selectedSession) throw unavailable();
    const ice = getCallIceConfig({ urls: env.CALL_TURN_URLS, secret: env.CALL_TURN_SECRET, allowInsecureLoopback: env.isTest });
    res.json(createApiResponse(true, { ice }));
  } catch (error) { next(error); }
});

router.post('/:id/actions', async (req, res, next) => {
  try {
    if (!validId(req.params.id)) throw unavailable();
    const { action } = req.body ?? {};
    if (!['accept', 'cancel', 'decline', 'busy', 'hangup'].includes(action)) {
      throw new BadRequestError('That call action is not supported.', 'INVALID_CALL_ACTION');
    }
    const result = await calls.transition({ callId: req.params.id, actor: actor(req), action });
    if (result.ok) announce(result.call);
    sendResult(res, result);
  } catch (error) { next(error); }
});

export default router;
