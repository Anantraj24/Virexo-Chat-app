import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { getAllowedOrigins } from '../config/env.js';
import { socketAuthMiddleware } from './socketAuth.js';
import { setupSocketHandlers } from './socketHandler.js';

let io = null;

export function initSocketServer(httpServer, redis = null) {
  const allowed = getAllowedOrigins();
  io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, !origin || allowed.includes(origin)),
      credentials: true,
    },
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;
      callback(null, !origin || allowed.includes(origin));
    },
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  if (redis) io.adapter(createAdapter(redis.publisher, redis.subscriber, {
    publishOnSpecificResponseChannel: true,
  }));
  io.use(socketAuthMiddleware);
  io.on('connection', (socket) => setupSocketHandlers(io, socket));
  return io;
}

export function getIO() {
  if (!io) throw new Error('Socket.IO server has not been initialized');
  return io;
}
