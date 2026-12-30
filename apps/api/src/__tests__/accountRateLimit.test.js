import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createAccountRateLimiter } from '../middleware/rateLimiter.js';

describe('authenticated operation rate budgets', () => {
  it('isolates users behind the same IP and separates operation buckets', async () => {
    const app = express();
    // These synthetic identities exist only in the isolated HTTP test.
    app.use((req, _res, next) => {
      const id = req.get('x-fixture-account');
      if (id) req.user = { id };
      next();
    });
    const limiter = (scope) => createAccountRateLimiter({
      scope, max: 2, windowMs: 60_000, message: 'Wait before retrying.', skip: () => false,
    });
    app.post('/message', limiter('test-message-write'), (_req, res) => res.sendStatus(204));
    app.post('/media', limiter('test-media-upload'), (_req, res) => res.sendStatus(204));
    app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ code: err.code }));
    const send = (path, id) => request(app).post(path).set('x-fixture-account', id);
    await send('/message', 'fixture-a').expect(204);
    await send('/message', 'fixture-a').expect(204);
    const blocked = await send('/message', 'fixture-a').expect(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    await send('/message', 'fixture-b').expect(204);
    await send('/media', 'fixture-a').expect(204);
    await request(app).post('/message').expect(401);
  });
});
