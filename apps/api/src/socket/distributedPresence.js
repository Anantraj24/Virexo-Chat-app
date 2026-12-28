import { getSocketRedisConnection } from './socketRedis.js';

const ttlMs = 36_000;
const heartbeatMs = 12_000;
const leaseKey = (userId) => `virexo:presence:v1:${userId}`;

const renew = `
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
  redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[1])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
`;

const countLive = `
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  return redis.call('ZCOUNT', KEYS[1], '(' .. now, '+inf')
`;

export function trackDistributedPresence(socket) {
  const key = leaseKey(socket.userId);

  async function heartbeat() {
    if (!socket.connected) return;
    try {
      await getSocketRedisConnection()?.eval(renew, 1, key, socket.id, ttlMs);
    } catch {
      // No optimistic presence update: the current lease expires on Redis time.
    }
  }

  void heartbeat();
  const timer = setInterval(() => { void heartbeat(); }, heartbeatMs);
  timer.unref();
  socket.once('disconnect', () => {
    clearInterval(timer);
    // When Redis is unavailable or a process dies, the lease expires automatically.
    void getSocketRedisConnection()?.zrem(key, socket.id).catch(() => {});
  });
}

export async function readDistributedPresence(userId) {
  const redis = getSocketRedisConnection();
  if (!redis) return null;
  try {
    return await redis.eval(countLive, 1, leaseKey(userId)) > 0 ? 'online' : 'offline';
  } catch {
    return null;
  }
}
