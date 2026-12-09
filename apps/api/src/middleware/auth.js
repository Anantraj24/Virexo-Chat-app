import { verifyAccessToken } from '../utils/token.js';
import { UnauthorizedError, ForbiddenError } from '../utils/errors.js';
import prisma from '../config/prisma.js';
import { env, getAllowedOrigins } from '../config/env.js';

export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedError('Authentication token is missing', 'NO_TOKEN');
    }

    const token = authHeader.split(' ')[1];
    const decoded = verifyAccessToken(token);

    if (!decoded) {
      throw new UnauthorizedError('Access token is invalid or expired', 'TOKEN_EXPIRED');
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId }
    });
    
    if (!user) {
      throw new UnauthorizedError('User session no longer exists', 'USER_NOT_FOUND');
    }

    if (user.accountStatus !== 'active') {
      throw new ForbiddenError('Your account has been suspended', 'ACCOUNT_SUSPENDED');
    }

    if (decoded.familyId) {
      const active = await prisma.refreshToken.findFirst({
        where: { userId: user.id, familyId: decoded.familyId, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!active) throw new UnauthorizedError('This session is no longer active', 'SESSION_REVOKED');
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

export function authorizeAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    next(new ForbiddenError('Access denied: Admin privileges required', 'ADMIN_REQUIRED'));
  }
}


// Protect cookie mutations as well as credential sign-in from cross-origin browsers.
export function guardAuthOrigin(req, _res, next) {
  const origin = req.get('Origin');
  const browserSite = req.get('Sec-Fetch-Site');
  const optedInCrossSite = env.isProduction && process.env.VIREXO_CROSS_SITE_COOKIE === '1';
  const configured = !origin || getAllowedOrigins().includes(origin);
  const developmentProxy = !env.isProduction && browserSite === 'same-origin';
  if ((!configured && !developmentProxy)
      || (browserSite === 'cross-site' && (!optedInCrossSite || !origin || !configured))) {
    return next(new ForbiddenError('This sign-in request did not come from Virexo', 'AUTH_ORIGIN_DENIED'));
  }
  next();
}
