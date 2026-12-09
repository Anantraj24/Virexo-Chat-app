import Redis from 'ioredis';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

function client() {
  const redis = new Redis(env.REDIS_URL, {
    lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1,
    connectTimeout: 4000, commandTimeout: 3500,
  });
  redis.on('error', () => logger.warn('[Redis] Connection unavailable'));
  return redis;
}

let primary;
let subscriber;

const increment = `
  local total = redis.call('INCR', KEYS[1])
  if total == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
  return {total, redis.call('PTTL', KEYS[1])}
`;
const decrement = `
  local value = tonumber(redis.call('GET', KEYS[1]) or '0')
  if value > 0 then redis.call('DECR', KEYS[1]) end
  return 0
`;

export function rateStore(scope) {
  if (!env.REDIS_URL || env.isTest) return undefined;
  const prefix = 'virexo:ratelimit:' + scope + ':';
  let windowMs;
  const key = (id) => prefix + id;
  return {
    prefix,
    localKeys: false,
    init(options) { windowMs = options.windowMs; },
    async increment(id) {
      const [totalHits, ttl] = await primary.eval(increment, 1, key(id), windowMs);
      return { totalHits, resetTime: new Date(Date.now() + Math.max(0, ttl)) };
    },
    async decrement(id) { await primary.eval(decrement, 1, key(id)); },
    async resetKey(id) { await primary.del(key(id)); },
  };
}

export async function connectRedis() {
  if (!env.REDIS_URL || env.isTest) return null;
  primary ??= client();
  subscriber ??= client();
  await Promise.all([primary.connect(), subscriber.connect()]);
  return { publisher: primary, subscriber };
}

export function isRedisReady() {
  return !env.REDIS_URL || (primary?.status === 'ready' && subscriber?.status === 'ready');
}

export function disconnectRedis() {
  primary?.disconnect();
  subscriber?.disconnect();
}
