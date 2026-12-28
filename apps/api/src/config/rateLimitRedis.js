import Redis from 'ioredis';
import { env } from './env.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

let client;
let unavailable = false;

export function startRateLimitRedis() {
  if (!env.REDIS_URL || client) return;
  client = new Redis(env.REDIS_URL, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    connectTimeout: 1500,
    commandTimeout: 1500,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
  });
  client.on('error', () => {
    if (!unavailable) logger.warn('[Rate limit] Redis unavailable.');
    unavailable = true;
  });
  client.on('ready', () => {
    unavailable = false;
    logger.info('[Rate limit] Redis available.');
  });
}

export function isRateLimitReady() {
  return !env.REDIS_URL || client?.status === 'ready';
}

export function closeRateLimitRedis() {
  client?.disconnect();
  client = undefined;
}

const incrementWithExpiry = `
  local hits = redis.call('INCR', KEYS[1])
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  return { hits, ttl }
`;

async function runWhenReady(operation) {
  try {
    if (client?.status !== 'ready') throw new Error('Redis not ready');
    return await operation(client);
  } catch {
    throw new AppError('Temporarily unavailable. Please try again shortly.', 503, 'RATE_LIMIT_UNAVAILABLE');
  }
}

export function rateLimitStore(scope) {
  if (!env.REDIS_URL) return undefined;
  const prefix = `virexo:limit:v1:${scope}:`;
  let windowMs;

  return {
    prefix,
    localKeys: false,
    init(options) {
      windowMs = options.windowMs;
    },
    async increment(key) {
      const [totalHits, ttl] = await runWhenReady((redis) =>
        redis.eval(incrementWithExpiry, 1, prefix + key, windowMs)
      );
      return { totalHits, resetTime: new Date(Date.now() + ttl) };
    },
    async decrement(key) {
      await runWhenReady((redis) => redis.eval(
        "if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then return redis.call('DECR', KEYS[1]) end",
        1,
        prefix + key
      ));
    },
    async resetKey(key) {
      await runWhenReady((redis) => redis.del(prefix + key));
    },
  };
}
