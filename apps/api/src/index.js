import http from 'node:http';
import app from './app.js';
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { connectRedis, disconnectRedis } from './config/redis.js';
import { logger } from './utils/logger.js';
import { initSocketServer } from './socket/socketServer.js';

let httpServer;
let io;
let stopping = false;

async function startServer() {
  if (!env.DATABASE_URL) throw new Error('Set DATABASE_URL before starting Virexo');
  await connectDB();
  const redis = await connectRedis();
  httpServer = http.createServer(app);
  io = initSocketServer(httpServer, redis);
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(Number(env.PORT), process.env.BIND_HOST || '0.0.0.0', resolve);
  });
  logger.info(`Virexo is listening on port ${env.PORT}; ${redis ? 'Redis cluster enabled' : 'single-node mode'}`);
}

async function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  const timer = setTimeout(() => process.exit(1), 10000);
  timer.unref();
  try {
    if (io) await new Promise((resolve) => io.close(resolve));
    else if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
    disconnectRedis();
    await disconnectDB();
  } finally {
    process.exit(exitCode);
  }
}

if (!env.isTest) {
  startServer().catch(() => {
    logger.error('Virexo failed to start: confirm the database, Redis and environment configuration.');
    return shutdown(1);
  });
  process.once('SIGTERM', () => shutdown());
  process.once('SIGINT', () => shutdown());
  process.once('unhandledRejection', () => shutdown(1));
  process.once('uncaughtException', () => shutdown(1));
}
export { app, httpServer };
export default app;
