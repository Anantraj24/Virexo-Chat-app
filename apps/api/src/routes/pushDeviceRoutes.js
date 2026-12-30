import express from 'express';
import { createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { authenticate } from '../middleware/auth.js';
import { pushRegistrationLimiter } from '../middleware/rateLimiter.js';
import { AppError, BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { validInstallationId } from '../services/push/fcmTransport.js';
import { digestRegistration, parseRegistryKey, sealRegistration } from '../services/push/sealedRegistration.js';
import { withAccountSessionLock } from '../services/refreshSessionService.js';

const router = express.Router();
const disabled = () => new NotFoundError('Device registration unavailable.', 'DEVICE_REGISTRATION_UNAVAILABLE');
const conflict = () => new AppError('Could not register this installation.', 409, 'INSTALLATION_UNAVAILABLE');
const current = (req) => ({ userId: req.user.id, familyId: req.sessionFamilyId });

router.use(authenticate, (req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.PUSH_DEVICE_REGISTRATION_ENABLED) return next(disabled());
  if (!req.sessionFamilyId) return next(new UnauthorizedError('Sign in again before enabling push.', 'PUSH_SESSION_REQUIRED'));
  next();
});

router.get('/current', async (req, res, next) => {
  try {
    const exists = await prisma.pushDevice.findUnique({
      where: { userId_familyId: current(req) }, select: { id: true },
    });
    res.json(createApiResponse(true, { registered: Boolean(exists) }));
  } catch (error) { next(error); }
});

router.put('/current', pushRegistrationLimiter, async (req, res, next) => {
  try {
    const key = parseRegistryKey(env.PUSH_REGISTRY_KEY);
    if (!key) throw new AppError('Device registration is not configured.', 503, 'PUSH_CONFIG_REQUIRED');
    const { installationId } = req.body ?? {};
    if (!validInstallationId(installationId)) {
      throw new BadRequestError('Invalid Firebase installation ID.', 'INVALID_INSTALLATION_ID');
    }
    const { userId, familyId } = current(req);
    const identifierHash = digestRegistration(installationId);
    const result = await withAccountSessionLock(userId, async (tx) => {
      const valid = await tx.refreshToken.findFirst({
        where: { userId, familyId, expiresAt: { gt: new Date() }, user: { accountStatus: 'active' } },
        select: { id: true },
      });
      if (!valid) return false;
      const existing = await tx.pushDevice.findUnique({ where: { identifierHash }, select: { id: true, userId: true, familyId: true } });
      if (existing && existing.userId !== userId) throw conflict();
      if (existing && existing.familyId !== familyId) await tx.pushDevice.delete({ where: { id: existing.id } });
      const sealedIdentifier = sealRegistration(installationId, userId, familyId, key);
      await tx.pushDevice.upsert({
        where: { userId_familyId: { userId, familyId } },
        create: { userId, familyId, identifierHash, sealedIdentifier },
        update: { identifierHash, sealedIdentifier },
      });
      return true;
    });
    if (!result) throw new UnauthorizedError('Sign in again before enabling push.', 'PUSH_SESSION_REQUIRED');
    res.json(createApiResponse(true, { registered: true }));
  } catch (error) { next(error.code === 'P2002' ? conflict() : error); }
});

router.delete('/current', pushRegistrationLimiter, async (req, res, next) => {
  try {
    const scope = current(req);
    await withAccountSessionLock(scope.userId, (tx) => tx.pushDevice.deleteMany({ where: scope }));
    res.status(204).end();
  } catch (error) { next(error); }
});

export default router;
