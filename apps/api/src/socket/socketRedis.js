import Redis from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

let bridge;

export const getSocketRedisConnection = () => bridge?.ready ? bridge.publisher : null;

export const isSocketRedisReady = () => !env.SOCKET_REDIS_URL || Boolean(bridge?.ready);

export function configureSocketRedis(io) {
  if (!env.SOCKET_REDIS_URL) return;

  const connect = (enableOfflineQueue) => new Redis(env.SOCKET_REDIS_URL, {
    enableOfflineQueue,
    connectTimeout: 1500,
    commandTimeout: 1500,
    autoResendUnfulfilledCommands: false,
    retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
  });
  const publisher = connect(false);
  const subscriber = connect(true);
  const state = { publisher, subscriber, ready: false, closing: false, generation: 0, timer: null };
  bridge = state;

  function lost() {
    state.generation += 1;
    if (!state.ready) return;
    state.ready = false;
    if (state.closing) return;
    logger.warn('[Socket.IO] Redis transport unavailable; clients will reconnect.');
    for (const socket of io.of('/').sockets.values()) socket.conn.close();
  }

  function safeCommand(client, method, onFailure = lost) {
    return (...args) => client[method](...args).catch(() => {
      onFailure();
      return 0;
    });
  }

  // The adapter treats publish/subscribe as fire-and-forget. Do not let rejected Redis
  // commands become unhandled promises or replay broadcasts after Redis recovers.
  io.adapter(createAdapter(
    {
      publish: safeCommand(publisher, 'publish'),
      on: publisher.on.bind(publisher),
      off: publisher.off.bind(publisher),
    },
    {
      psubscribe: safeCommand(subscriber, 'psubscribe'),
      subscribe: safeCommand(subscriber, 'subscribe'),
      punsubscribe: safeCommand(subscriber, 'punsubscribe'),
      unsubscribe: safeCommand(subscriber, 'unsubscribe'),
      on: subscriber.on.bind(subscriber),
      off: subscriber.off.bind(subscriber),
    },
    { key: 'virexo:socket:v1', publishOnSpecificResponseChannel: true }
  ));

  let probing = false;
  async function check() {
    if (state.closing || probing || publisher.status !== 'ready' || subscriber.status !== 'ready') return;
    probing = true;
    const generation = state.generation;
    try {
      // On the subscriber this also waits behind resubscription commands.
      await Promise.all([publisher.ping(), subscriber.ping()]);
      if (generation !== state.generation || state.closing) return;
      if (!state.ready) logger.info('[Socket.IO] Redis transport ready.');
      state.ready = true;
    } catch {
      lost();
    } finally {
      probing = false;
    }
  }

  for (const client of [publisher, subscriber]) {
    client.on('error', lost);
    client.on('close', lost);
    client.on('ready', () => { void check(); });
  }
  state.timer = setInterval(() => { void check(); }, 2000);
  state.timer.unref();
}

export function closeSocketRedis() {
  if (!bridge) return;
  bridge.closing = true;
  clearInterval(bridge.timer);
  bridge.publisher.disconnect();
  bridge.subscriber.disconnect();
  bridge = undefined;
}
