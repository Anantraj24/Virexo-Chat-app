import { verifyAccessToken } from '../utils/token.js';
import prisma from '../config/prisma.js';

export async function socketAuthMiddleware(socket, next) {
  const deny = () => {
    const error = new Error('Sign in to connect to chat');
    error.data = { code: 'AUTH_REQUIRED' };
    return next(error);
  };
  try {
    let token = socket.handshake.auth?.token;
    if (typeof token !== 'string') {
      const header = socket.handshake.headers?.authorization;
      token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : undefined;
    }
    if (!token) return deny();
    const payload = verifyAccessToken(token);
    if (!payload?.userId || !Number.isFinite(payload.exp)) return deny();
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { id: true, username: true, displayName: true, accountStatus: true, privacySettings: true },
    });
    if (user?.accountStatus !== 'active') return deny();
    if (payload.familyId) {
      const active = await prisma.refreshToken.findFirst({
        where: { userId: user.id, familyId: payload.familyId, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!active) return deny();
    }
    socket.data.sessionFamily = payload.familyId || null;
    socket.data.expiresAt = payload.exp * 1000;
    socket.userId = user.id;
    socket.user = user;
    next();
  } catch { return deny(); }
}
