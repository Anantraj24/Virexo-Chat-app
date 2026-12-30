import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { rateLimitStore } from '../config/rateLimitRedis.js';
import { createApiErrorResponse } from '@virexo/shared';
import { UnauthorizedError } from '../utils/errors.js';

export const authLimiter = rateLimit({
  store: rateLimitStore('auth'),
  passOnStoreError: false,
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.isDevelopment ? 100 : 10, // Max 10 auth requests per IP in prod
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest, // Skip rate limiting during Vitest integration runs
  handler: (req, res) => {
    res.status(429).json(
      createApiErrorResponse({
        requestId: req.id,
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many authentication attempts. Please try again after 15 minutes.',
      })
    );
  },
});

export const searchLimiter = rateLimit({
  store: rateLimitStore('search'),
  passOnStoreError: false,
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // Max 30 search requests per IP per minute
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (req, res) => {
    res.status(429).json(
      createApiErrorResponse({
        requestId: req.id,
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many search requests. Please try again after a minute.',
      })
    );
  },
});

export const apiLimiter = rateLimit({
  store: rateLimitStore('api'),
  passOnStoreError: false,
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 300, // Max 300 requests per IP per 5 minutes
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: (req, res) => {
    res.status(429).json(
      createApiErrorResponse({
        requestId: req.id,
        code: 'TOO_MANY_REQUESTS',
        message: 'Too many requests. Please try again later.',
      })
    );
  },
});

// These middleware instances belong after authenticate(). Sharing the IP-only
// login quota with message sends can lock multiple legitimate users out.
export function createAccountRateLimiter({ scope, windowMs, max, message, skip = () => env.isTest }) {
  return rateLimit({
    store: rateLimitStore(scope),
    passOnStoreError: false,
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    keyGenerator: (req) => {
      const id = req.user?.id;
      if (typeof id !== 'string' || !id) {
        throw new UnauthorizedError('Authentication required.', 'NO_TOKEN');
      }
      return `account:${id}`;
    },
    handler: (req, res) => res.status(429).json(createApiErrorResponse({
      requestId: req.id,
      code: 'TOO_MANY_REQUESTS',
      message,
    })),
  });
}

export const messageWriteLimiter = createAccountRateLimiter({
  scope: 'message-write',
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many messages. Please wait a minute before retrying.',
});

export const conversationPreferenceLimiter = createAccountRateLimiter({
  scope: 'conversation-preference',
  windowMs: 60 * 1000,
  max: 30,
  message: 'Too many preference changes. Please wait a minute before retrying.',
});

export const communityMutationLimiter = createAccountRateLimiter({
  scope: 'community-mutation',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many community actions. Please try again later.',
});

export const pollVoteLimiter = createAccountRateLimiter({
  scope: 'poll-vote',
  windowMs: 60 * 1000,
  max: 30,
  message: 'Too many vote changes. Please wait a minute before retrying.',
});

export const mediaUploadLimiter = createAccountRateLimiter({
  scope: 'media-upload',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many uploads. Please try again later.',
});


export const pushRegistrationLimiter = createAccountRateLimiter({
  scope: 'push-registration',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many notification registration changes. Please try again later.',
});

export const reportMutationLimiter = createAccountRateLimiter({
  scope: 'report-mutation',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many reports. Please try again later.',
});

export const contactBlockLimiter = createAccountRateLimiter({
  scope: 'contact-block', windowMs: 60_000, max: 20,
  message: 'Too many contact preference changes. Try again shortly.',
});
