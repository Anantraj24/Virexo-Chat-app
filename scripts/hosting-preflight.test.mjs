import assert from 'node:assert/strict';
import test from 'node:test';
import { httpsOrigin, verifyHostingTarget } from './hosting-preflight.mjs';

const apiUrl = 'https://api.relay-fixture.invalid';
const webUrl = 'https://virexo-fixture.web.app';

test('rejects missing values, loopback, IPs, credentials and URLs with paths', () => {
  for (const value of [undefined, '', 'http://localhost:5000', 'https://localhost', 'https://127.0.0.1',
    'https://[::1]', 'https://login:pass@virexo-app.web.app', 'https://virexo-app.web.app/api', apiUrl]) {
    assert.throws(() => httpsOrigin(value, 'VITE_API_URL'), /public HTTPS origin/);
  }
});

const allowedApi = 'https://virexo-ci-api.web.app';
const response = (path, overrides = {}) => {
  const status = path.endsWith('/ready') ? 'ready' : 'healthy';
  const { headers = { 'access-control-allow-origin': webUrl, 'access-control-allow-credentials': 'true' },
    body = { success: true, data: { service: 'Virexo API', status, database: 'connected' } }, code = 200 } = overrides;
  return new globalThis.Response(JSON.stringify(body), { status: code, headers });
};

test('requires both public status endpoints and credentialed origin headers', async () => {
  const fetched = [];
  const result = await verifyHostingTarget({ apiUrl: allowedApi, webUrl, fetcher: async (url, opts) => {
    fetched.push(url);
    assert.equal(opts.headers.Origin, webUrl);
    assert.equal(opts.redirect, 'error');
    return response(url);
  }});
  assert.deepEqual(result, { apiOrigin: allowedApi, webOrigin: webUrl });
  assert.deepEqual(fetched, [allowedApi + '/health', allowedApi + '/ready']);
});

test('blocks an absent API, denied CORS and unavailable database', async () => {
  for (const [match, overrides] of [
    [/HTTP 404/, { code: 404 }],
    [/credentialed/, { headers: { 'access-control-allow-origin': '*' } }],
    [/ready status/, { body: { success: true, data: { status: 'ready', service: 'Virexo API', database: 'down' } } }],
  ]) {
    await assert.rejects(() => verifyHostingTarget({ apiUrl: allowedApi, webUrl,
      fetcher: async (path) => response(path, path.endsWith('/ready') ? overrides : {}) }), match);
  }
});
