import { getSocketRedisConnection } from './socketRedis.js';

const ttlMs = 36_000;
const heartbeatMs = 12_000;
const historyTtlMs = 30 * 24 * 60 * 60 * 1000;
const leaseKey = (userId) => `virexo:presence:v1:${userId}`;
const activityKey = (userId) => `virexo:presence:activity:v1:${userId}`;

// All lease decisions and timestamps come from the Redis clock. "seen" is the
// latest confirmed heartbeat/disconnect; "offline" is a completed offline period.
const clock = `
  local clock = redis.call('TIME')
  local now = clock[1] * 1000 + math.floor(clock[2] / 1000)
  local seen = tonumber(redis.call('HGET', KEYS[2], 'seen')) or 0
  local offline = tonumber(redis.call('HGET', KEYS[2], 'offline')) or 0
`;

const renew = clock + `
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
  if redis.call('ZCARD', KEYS[1]) == 0 and seen > offline then
    redis.call('HSET', KEYS[2], 'offline', seen)
  end
  redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[1])
  redis.call('PEXPIRE', KEYS[1], ARGV[2])
  redis.call('HSET', KEYS[2], 'seen', math.max(seen, now))
  redis.call('PEXPIRE', KEYS[2], ARGV[3])
`;

const release = clock + `
  local expires = tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1])) or 0
  redis.call('ZREM', KEYS[1], ARGV[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
  if expires > now then
    seen = math.max(seen, now)
    redis.call('HSET', KEYS[2], 'seen', seen)
    if redis.call('ZCARD', KEYS[1]) == 0 then
      redis.call('HSET', KEYS[2], 'offline', math.max(offline, seen))
    end
    redis.call('PEXPIRE', KEYS[2], ARGV[2])
  end
`;

const snapshot = clock + `
  local live = redis.call('ZCOUNT', KEYS[1], '(' .. now, '+inf')
  if live > 0 then return {1, offline} end
  return {0, math.max(seen, offline)}
`;

export function trackDistributedPresence(socket) {
  const keys = [leaseKey(socket.userId), activityKey(socket.userId)];

  async function heartbeat() {
    if (!socket.connected) return;
    try {
      await getSocketRedisConnection()?.eval(renew, 2, ...keys, socket.id, ttlMs, historyTtlMs);
    } catch {
      // No optimistic presence update: the current lease expires on Redis time.
    }
  }

  void heartbeat();
  const timer = setInterval(() => { void heartbeat(); }, heartbeatMs);
  timer.unref();
  socket.once('disconnect', () => {
    clearInterval(timer);
    // A process crash or Redis outage cannot record an exact disconnect;
    // the previous observed heartbeat remains the best available timestamp.
    void getSocketRedisConnection()?.eval(release, 2, ...keys, socket.id, historyTtlMs).catch(() => {});
  });
}

export async function readDistributedPresence(userId) {
  const redis = getSocketRedisConnection();
  if (!redis) return null;
  try {
    const result = await redis.eval(snapshot, 2, leaseKey(userId), activityKey(userId));
    if (!Array.isArray(result) || result.length !== 2 || ![0, 1].includes(Number(result[0]))) return null;
    const lastSeenMs = Number(result[1]);
    return {
      status: Number(result[0]) === 1 ? 'online' : 'offline',
      lastSeen: Number.isSafeInteger(lastSeenMs) && lastSeenMs > 0 ? new Date(lastSeenMs).toISOString() : null,
    };
  } catch {
    return null;
  }
}
