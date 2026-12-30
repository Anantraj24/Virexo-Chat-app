import { expect, it } from 'vitest';
import { createFcmTransport } from '../services/push/fcmTransport.js';

const installation = 'SyntheticFcmInstallation01';
const projectId = 'virexo-fixture';
const token = 'synthetic-provider-token';
const ack = (body, status = 200) => new globalThis.Response(JSON.stringify(body), { status });

it('posts a short-lived generic wake with project and installation scope and no chat content', async () => {
  const adapter = createFcmTransport({
    projectId, getAccessToken: () => token,
    fetcher: async (url, config) => {
      expect(url).toBe('https://fcm.googleapis.com/v1/projects/virexo-fixture/messages:send');
      expect(config.method).toBe('POST');
      expect(config.redirect).toBe('error');
      expect(config.headers.Authorization).toBe(`Bearer ${token}`);
      expect(JSON.parse(config.body)).toEqual({
        message: {
          fid: installation,
          data: { kind: 'sync_messages' },
          android: { ttl: '60s', collapse_key: 'chat_updates', priority: 'HIGH' },
        },
      });
      return ack({ name: 'projects/virexo-fixture/messages/fixture-message' });
    },
  });
  expect(await adapter.sendWake(installation)).toEqual({ status: 'accepted' });
});

it('only classifies a documented unregistered FID as removable and never fabricates delivery', async () => {
  const documented = { error: { details: [{
    '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED',
  }] } };
  const fixtures = [
    [404, documented, 'unregistered'], [404, {}, 'rejected'], [429, {}, 'retryable'], [503, {}, 'retryable'],
    [403, {}, 'credentials_unavailable'], [200, {}, 'retryable'],
  ];
  for (const [code, body, status] of fixtures) {
    const adapter = createFcmTransport({ projectId, getAccessToken: () => token, fetcher: () => ack(body, code) });
    expect(await adapter.sendWake(installation)).toEqual({ status });
  }
});

it('does not call external APIs for invalid identifiers or unusable credentials', async () => {
  const adapter = createFcmTransport({ projectId, getAccessToken: () => '', fetcher: () => { throw new Error('never call'); } });
  expect(await adapter.sendWake('invalid')).toEqual({ status: 'invalid_installation' });
  expect(await adapter.sendWake(installation)).toEqual({ status: 'credentials_unavailable' });
});

it('sends only a call wake kind with bounded ring TTL and rejects out-of-range TTL', async () => {
  const adapter = createFcmTransport({
    projectId, getAccessToken: () => token,
    fetcher: async (_url, config) => {
      const {message} = JSON.parse(config.body);
      expect(message.fid).toBe(installation);
      expect(message.data).toEqual({kind:'sync_calls'});
      expect(message.android.collapse_key).toBe('call_updates');
      expect(parseInt(message.android.ttl)).toBeLessThanOrEqual(15);
      expect(parseInt(message.android.ttl)).toBeGreaterThan(0);
      return ack({name:'fixture'});
    },
  });
  expect(await adapter.sendCallWake(installation,31)).toEqual({status:'rejected'});
  expect(await adapter.sendCallWake(installation,15)).toEqual({status:'accepted'});
});
