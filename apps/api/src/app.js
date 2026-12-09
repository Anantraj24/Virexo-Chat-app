import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { APP_NAME, APP_VERSION, createApiResponse } from '@virexo/shared';
import { env, validateEnv, getAllowedOrigins } from './config/env.js';
import { isDBConnected } from './config/db.js';
import { isRedisReady } from './config/redis.js';
import { requestIdMiddleware } from './middleware/requestId.js';
import { errorHandler } from './middleware/errorHandler.js';
import { NotFoundError } from './utils/errors.js';
import { logger } from './utils/logger.js';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import conversationRoutes from './routes/conversationRoutes.js';
import messageRoutes from './routes/messageRoutes.js';
import mediaRoutes from './routes/mediaRoutes.js';
import searchRoutes from './routes/searchRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { apiLimiter } from './middleware/rateLimiter.js';

// Validate environment on boot
validateEnv();

const app = express();
app.disable('x-powered-by');
if (env.TRUST_PROXY_HOPS) app.set('trust proxy', env.TRUST_PROXY_HOPS);

// Security & Parsing Middleware Pipeline
app.use(requestIdMiddleware);
app.use(helmet({ contentSecurityPolicy: { directives: {
  imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
  mediaSrc: ["'self'", 'blob:', 'https://res.cloudinary.com'],
  connectSrc: ["'self'", ...getAllowedOrigins().map((origin) => origin.replace(/^http/u, 'ws'))],
  upgradeInsecureRequests: env.isProduction ? [] : null,
} } }));
app.use(
  cors({
    origin: (origin, callback) => {
      // Check allowed origins list (supports comma-separated list in CLIENT_URL)
      const allowed = getAllowedOrigins();
      if (!origin || allowed.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
  })
);
app.use(cookieParser());
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Request Logging Middleware
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    logger.info(`${req.method} ${req.path} ${res.statusCode} ${duration}ms`, {
      requestId: req.id,
    });
  });
  next();
});

// Liveness Endpoint (/health)
app.get('/health', (req, res) => {
  res.status(200).json(
    createApiResponse(true, {
      service: `${APP_NAME} API`,
      version: APP_VERSION,
      status: 'healthy',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    })
  );
});

// Readiness Endpoint (/ready)
app.get('/ready', async (req, res) => {
  const dbStatus = await isDBConnected() && isRedisReady();
  if (dbStatus) {
    return res.status(200).json(
      createApiResponse(true, {
        service: `${APP_NAME} API`,
        status: 'ready',
        database: 'connected',
        timestamp: new Date().toISOString(),
      })
    );
  } else {
    return res.status(503).json(
      createApiResponse(false, null, {
        code: 'SERVICE_UNAVAILABLE',
        message: 'A required backing service is unavailable',
        database: 'disconnected',
      })
    );
  }
});

// API v1 Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/search', searchRoutes);

// Apply generic rate limiter to other routes
app.use('/api/v1', apiLimiter);

app.use('/api/v1/users', userRoutes);
app.use('/api/v1/conversations', conversationRoutes);
app.use('/api/v1/messages', messageRoutes);
app.use('/api/v1/media', mediaRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/admin', adminRoutes);

// Serve the compiled SPA and the API on one origin, including browser deep links.
const webDir = fileURLToPath(new URL('../../web/dist/', import.meta.url));
if (!env.isTest && existsSync(webDir + 'index.html')) {
  app.use(express.static(webDir, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api(?:\/|$)|assets(?:\/|$)|socket\.io(?:\/|$))[^.]*$/u, (req, res, next) => {
    if (!req.accepts('html')) return next();
    res.set('Cache-Control', 'no-cache');
    return res.sendFile(webDir + 'index.html');
  });
}

// Root Info Endpoint
app.get('/', (req, res) => {
  res.status(200).json(
    createApiResponse(true, {
      name: APP_NAME,
      version: APP_VERSION,
      health: '/health',
      readiness: '/ready',
      auth: '/api/v1/auth',
      users: '/api/v1/users',
      conversations: '/api/v1/conversations',
      messages: '/api/v1/messages',
      media: '/api/v1/media',
    })
  );
});

// 404 Handler
app.use((req, res, next) => {
  next(new NotFoundError(`Cannot ${req.method} ${req.path}`, 'ROUTE_NOT_FOUND'));
});

// Centralized Error Handling Middleware
app.use(errorHandler);

export default app;
