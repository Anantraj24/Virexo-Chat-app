import { verifyAccessToken } from '../utils/token.js';
import prisma from '../config/prisma.js';
import { isAccessSessionActive } from '../services/refreshSessionService.js';

export async function socketAuthMiddleware(socket, next) {
  try {
    // Extract token from handshake auth or headers
    let token = socket.handshake.auth?.token;
    if (!token && socket.handshake.headers?.authorization) {
      const authHeader = socket.handshake.headers.authorization;
      if (authHeader.startsWith('Bearer ')) {
        token = authHeader.substring(7);
      }
    }

    if (!token) {
      return next(new Error('Authentication required: Token missing'));
    }

    // Verify access JWT
    const payload = verifyAccessToken(token);
    if (!payload || !payload.userId) {
      return next(new Error('Authentication failed: Invalid access token'));
    }

    // Fetch user profile
    const user = await prisma.user.findUnique({
      where: { id: payload.userId }
    });
    
    if (!user || user.accountStatus === 'closed') {
      return next(new Error('Authentication failed: User no longer exists'));
    }

    if (user.accountStatus === 'suspended') {
      return next(new Error('Authentication failed: Account suspended'));
    }

    if (!(await isAccessSessionActive(user.id, payload.sid))) {
      return next(new Error('Authentication failed: Login session has ended'));
    }

    // Attach user session to socket
    socket.userId = payload.userId;
    socket.user = user;
    socket.sessionFamilyId = payload.sid;

    next();
  } catch {
    next(new Error('Authentication failed'));
  }
}
