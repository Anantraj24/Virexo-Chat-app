import { afterEach, describe, expect, it } from 'vitest';
import { env, validateEnv } from '../config/env.js';
import { isRateLimitReady, rateLimitStore } from '../config/rateLimitRedis.js';

const initialUrl = env.REDIS_URL;

afterEach(() => {
  env.REDIS_URL = initialUrl;
});

describe('optional shared Redis rate limit', () => {
  it('leaves the built-in limiter active when Redis is not configured', () => {
    env.REDIS_URL = '';
    expect(rateLimitStore('auth')).toBeUndefined();
    expect(isRateLimitReady()).toBe(true);
  });

  it('fails closed without silently switching to memory when Redis is configured', async () => {
    env.REDIS_URL = 'redis://127.0.0.1:56379';
    const store = rateLimitStore('auth');
    store.init({ windowMs: 1000 });
    expect(isRateLimitReady()).toBe(false);
    await expect(store.increment('synthetic-client')).rejects.toMatchObject({
      statusCode: 503,
      code: 'RATE_LIMIT_UNAVAILABLE',
    });
  });

  it('rejects unsupported Redis connection URLs without printing their value', () => {
    env.REDIS_URL = 'https://private-value.example.test';
    expect(validateEnv).toThrow('REDIS_URL must be a redis:// or rediss:// connection URL');
    try {
      validateEnv();
    } catch (error) {
      expect(error.message).not.toContain('private-value');
    }
  });
});
