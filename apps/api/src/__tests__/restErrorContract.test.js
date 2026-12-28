import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import examples from '../../../../packages/shared/contracts/rest-v1.errors.json' with { type: 'json' };
import app from '../app.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { requestIdMiddleware } from '../middleware/requestId.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

const cases = examples.cases;
const privateMarker = 'fixture-only-value';

afterEach(() => vi.restoreAllMocks());

function assertError(res, expected) {
  expect(res.status).toBe(expected.status);
  expect(res.body).toMatchObject({
    success: false,
    data: null,
    error: { code: expected.code, message: expected.message },
  });
  expect(res.body.requestId).toEqual(res.headers['x-request-id']);
  expect(typeof res.body.requestId).toBe('string');
  expect(new Date(res.body.timestamp).toISOString()).toBe(res.body.timestamp);
  expect(JSON.stringify(res.body)).not.toContain(privateMarker);
}

function errorFixture(error) {
  const isolated = express();
  isolated.use(requestIdMiddleware);
  isolated.get('/fixture', () => { throw error; });
  isolated.use(errorHandler);
  return isolated;
}

describe('REST V1 error contract', () => {
  it('returns a bounded error for an invalid JSON body', async () => {
    const res = await request(app).post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(`{"value":"${privateMarker}"`);
    assertError(res, cases.invalidJson);
  });

  it('returns 413 for a body above the JSON limit', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ value: privateMarker.repeat(10000) });
    assertError(res, cases.payloadTooLarge);
  });

  it('reports an unapproved origin without echoing its value', async () => {
    const res = await request(app).get('/health').set('Origin', 'https://fixture-only-value.invalid');
    assertError(res, cases.originRejected);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('omits request URLs and query values from output and log metadata', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {});
    const errorLog = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const id = 'diagnostic-id_01';
    const res = await request(app).get(`/fixture-only-value?search=${privateMarker}`).set('X-Request-ID', id);
    assertError(res, cases.routeMissing);
    expect(res.body.requestId).toBe(id);
    expect(log).toHaveBeenCalledWith('HTTP request finished', expect.objectContaining({ requestId: id, status: 404 }));
    expect(JSON.stringify(log.mock.calls)).not.toContain(privateMarker);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('replaces an unusable incoming request ID', async () => {
    const res = await request(app).get('/route-not-found')
      .set('X-Request-ID', 'fixture-only-value/invalid/id');
    assertError(res, cases.routeMissing);
    expect(res.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps infrastructure exception messages and metadata private', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const error = new Error(privateMarker);
    error.code = 'SYNTHETIC_UPSTREAM';
    error.details = { value: privateMarker };
    const res = await request(errorFixture(error)).get('/fixture');
    assertError(res, cases.unexpected);
    expect(res.body.error.details).toBeUndefined();
    expect(log).toHaveBeenCalledWith('HTTP request failed', {
      requestId: res.body.requestId,
      status: 500,
      code: cases.unexpected.code,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain(privateMarker);
  });

  it('preserves a stable conflict code for a duplicate database record', async () => {
    const error = new Error(privateMarker);
    error.name = 'PrismaClientKnownRequestError';
    error.code = 'P2002';
    const res = await request(errorFixture(error)).get('/fixture');
    assertError(res, cases.uniqueConflict);
  });

  it('preserves fail-closed Redis behavior without exposing connection data', async () => {
    const res = await request(errorFixture(new AppError(privateMarker, 503, 'RATE_LIMIT_UNAVAILABLE'))).get('/fixture');
    assertError(res, cases.limiterUnavailable);
  });
});
