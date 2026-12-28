import http from 'node:http';
import app from './app.js';
import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { logger } from './utils/logger.js';
import { closeRateLimitRedis, startRateLimitRedis } from './config/rateLimitRedis.js';
import { initSocketServer } from './socket/socketServer.js';
import { closeSocketRedis } from './socket/socketRedis.js';

let httpServer;
let socketServer;
let stopping = false;

async function startServer() {
  try {
    await connectDB();
    if (stopping) return;

    startRateLimitRedis();
    httpServer = http.createServer(app);
    socketServer = initSocketServer(httpServer);
    httpServer.on('error', () => {
      logger.error('[Server] HTTP listener failed to start or stopped unexpectedly.');
      void gracefulShutdown('SERVER_ERROR', 1);
    });
    httpServer.listen(env.PORT, () => {
      logger.info(`[Virexo API] Server running on port ${httpServer.address().port} in ${env.NODE_ENV} mode`);
    });
  } catch {
    logger.error('[Server] Startup failed.');
    await gracefulShutdown('START_FAILURE', 1);
  }
}

async function gracefulShutdown(reason, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  logger.info(`[Shutdown] ${reason}: closing Socket.IO, HTTP and PostgreSQL.`);

  const deadline = setTimeout(() => {
    logger.error('[Shutdown] Cleanup deadline exceeded.');
    process.exit(1);
  }, 10000);

  try {
    if (socketServer) {
      // Socket.IO closes upgraded connections as well as its HTTP listener.
      await socketServer.close();
    } else if (httpServer?.listening) {
      await new Promise((resolve, reject) => {
        httpServer.close((error) => error ? reject(error) : resolve());
      });
    }
    closeSocketRedis();
    closeRateLimitRedis();
    await disconnectDB();
    logger.info('[Shutdown] Transport and database closed.');
  } catch {
    logger.error('[Shutdown] Cleanup did not finish cleanly.');
    exitCode = 1;
  } finally {
    clearTimeout(deadline);
    process.exit(exitCode);
  }
}

if (!env.isTest) {
  process.on('SIGTERM', () => { void gracefulShutdown('SIGTERM'); });
  process.on('SIGINT', () => { void gracefulShutdown('SIGINT'); });

  process.on('unhandledRejection', (reason) => {
    logger.error('[Unhandled Rejection]', { reason: reason?.message || reason });
  });

  process.on('uncaughtException', (err) => {
    logger.error('[Uncaught Exception]', { error: err.message, stack: err.stack });
    void gracefulShutdown('UNCAUGHT_EXCEPTION', 1);
  });

  void startServer();
}

export { app, httpServer };
export default app;
