import express from 'express';
import { createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { pushRegistrationLimiter } from '../middleware/rateLimiter.js';
import { AppError, BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { parseWebSubscription, validPushPublicKey } from '../services/push/webSubscription.js';
import { digestRegistration, parseRegistryKey, sealWebSubscription } from '../services/push/sealedRegistration.js';
import { withAccountSessionLock } from '../services/refreshSessionService.js';

const router = express.Router();
const scope = (req) => ({ userId: req.user.id, familyId: req.sessionFamilyId });
const conflict = () => new AppError('Could not register this browser.', 409, 'WEB_PUSH_CONFLICT');
const signInAgain = () => new UnauthorizedError('Sign in again before enabling browser notifications.', 'PUSH_SESSION_REQUIRED');

function config() {
  const key = parseRegistryKey(env.WEB_PUSH_REGISTRY_KEY);
  const publicKey = env.WEB_PUSH_VAPID_PUBLIC_KEY;
  return key && validPushPublicKey(publicKey) ? { key, publicKey } : null;
}

router.use(authenticate, (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.WEB_PUSH_REGISTRATION_ENABLED) {
    return next(new NotFoundError('Browser notifications unavailable.', 'WEB_PUSH_UNAVAILABLE'));
  }
  if (!req.sessionFamilyId) return next(signInAgain());
  next();
});

router.get('/current', async (req, res, next) => {
  try {
    const publicKey = config()?.publicKey;
    if (!publicKey) return next(new AppError('Browser notifications are not configured.', 503, 'PUSH_CONFIG_REQUIRED'));
    const stored = await prisma.webPushSubscription.findFirst({
      where: { ...scope(req), OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { id: true },
    });
    res.json(createApiResponse(true, { enabled: Boolean(stored), publicKey }));
  } catch (error) { next(error); }
});

router.put('/current', pushRegistrationLimiter, async (req, res, next) => {
  try {
    const configured = config();
    if (!configured) throw new AppError('Browser notifications are not configured.', 503, 'PUSH_CONFIG_REQUIRED');
    const subscription = parseWebSubscription(req.body);
    if (!subscription) throw new BadRequestError('Unsupported browser subscription.', 'WEB_PUSH_INVALID');
    const account = scope(req);
    const accepted = await withAccountSessionLock(account.userId, async (tx) => {
      const now = new Date();
      const live = await tx.refreshToken.findFirst({
        where: { ...account, expiresAt: { gt: now }, user: { accountStatus: 'active' } },
        select: { id: true },
      });
      if (!live) return false;
      const endpointHash = digestRegistration(subscription.endpoint);
      const existing = await tx.webPushSubscription.findUnique({
        where: { endpointHash }, select: { id: true, userId: true, familyId: true },
      });
      if (existing && existing.userId !== account.userId) throw conflict();
      if (existing && existing.familyId !== account.familyId) {
        await tx.webPushSubscription.delete({ where: { id: existing.id } });
      }
      const expiresAt = subscription.expirationTime === null ? null : new Date(subscription.expirationTime);
      const sealedSubscription = sealWebSubscription(subscription, account.userId, account.familyId, configured.key);
      const data = { endpointHash, expiresAt, sealedSubscription };
      await tx.webPushSubscription.upsert({
        where: { userId_familyId: account }, create: { ...account, ...data }, update: data,
      });
      return true;
    });
    if (!accepted) throw signInAgain();
    res.json(createApiResponse(true, { enabled: true }));
  } catch (error) { next(error.code === 'P2002' ? conflict() : error); }
});

router.delete('/current', pushRegistrationLimiter, async (req, res, next) => {
  try {
    const account = scope(req);
    await withAccountSessionLock(account.userId, (tx) => tx.webPushSubscription.deleteMany({ where: account }));
    res.status(204).end();
  } catch (error) { next(error); }
});

export default router;
