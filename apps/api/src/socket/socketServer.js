import { Server } from 'socket.io';
import { env, getAllowedOrigins } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { socketAuthMiddleware } from './socketAuth.js';
import { trackBoundSocket, closeBoundSockets } from './sessionRooms.js';
import { setupSocketHandlers } from './socketHandler.js';
import { configureSocketRedis, isSocketRedisReady } from './socketRedis.js';

let io = null;

export function initSocketServer(httpServer) {
  const allowed = getAllowedOrigins();

  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || env.isDevelopment || allowed.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
    },
    allowRequest(request, callback) {
      const origin = request.headers.origin;
      const originAllowed = !origin || env.isDevelopment || allowed.includes(origin);
      callback(null, originAllowed && isSocketRedisReady());
    },
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  configureSocketRedis(io);

  // Handshake JWT authentication middleware
  io.use(socketAuthMiddleware);

  // Connection handler
  io.on('connection', (socket) => {
    trackBoundSocket(socket);
    setupSocketHandlers(io, socket);
  });

  logger.info('[Socket.IO] Server initialized successfully.');
  return io;
}

export function getIO() {
  if (!io) {
    throw new Error('Socket.IO server has not been initialized');
  }
  return io;
}


export function disconnectRevokedSession(userId, familyId) {
  if (!io) return;
  try {
    closeBoundSockets(io, userId, familyId);
  } catch {
    logger.warn('[Socket.IO] Could not notify sockets of a revoked login session.');
  }
}
