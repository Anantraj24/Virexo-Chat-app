import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../app.js';
import prisma from '../config/prisma.js';
import { isDBConnected } from '../config/db.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('database readiness', () => {
  it('returns 503 while PostgreSQL is down and 200 when it recovers', async () => {
    const probe = vi.spyOn(prisma, '$queryRaw')
      .mockRejectedValueOnce(new Error('database unreachable'))
      .mockResolvedValueOnce([{ '?column?': 1 }]);

    const notReady = await request(app).get('/ready');
    expect(notReady.status).toBe(503);
    expect(notReady.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(notReady.body.error.database).toBe('disconnected');
    expect(notReady.headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/health')).status).toBe(200);
    expect(probe).toHaveBeenCalledTimes(1);

    const ready = await request(app).get('/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.data.database).toBe('connected');
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('bounds a stalled probe, shares the pending query and checks again after it finishes', async () => {
    vi.useFakeTimers();
    let settle;
    const probe = vi.spyOn(prisma, '$queryRaw')
      .mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }))
      .mockResolvedValueOnce([{ '?column?': 1 }]);

    const results = Promise.all([isDBConnected(), isDBConnected()]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await results).toEqual([false, false]);
    expect(probe).toHaveBeenCalledTimes(1);
    settle([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await isDBConnected()).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
