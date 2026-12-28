import { createHmac } from 'node:crypto';
import { expect, it } from 'vitest';
import { getCallIceConfig } from '../services/calls/turnCredentials.js';

const secret = 'Synthetic-Only-Antiflake-Turn-Secret-For-Tests';
it('defaults to local peer mode and fails closed on incomplete or unsafe relay settings', () => {
  expect(getCallIceConfig({ urls: '', secret: '' })).toEqual({ iceServers: [], iceTransportPolicy: 'all' });
  for (const urls of ['', 'turn:relay.example.test:3478', 'turns:user@relay.example.test',
    'turns:relay.example.test:65536', 'turns:relay.example.test?transport=udp']) {
    expect(() => getCallIceConfig({ urls, secret })).toThrow('Call relay is not configured.');
  }
  expect(() => getCallIceConfig({ urls: 'turns:relay.example.test', secret: '' })).toThrow('Call relay is not configured.');
});

it('issues coturn-compatible, time-limited and per-request relay credentials without account identifiers', () => {
  const urls = 'turns:relay.example.test:5349?transport=tcp';
  const params = { urls, secret, now: () => 9_000_000 };
  const ice = getCallIceConfig(params);
  const [{ username, credential }] = ice.iceServers;
  expect(ice.iceTransportPolicy).toBe('relay');
  expect(ice.iceServers[0].urls).toEqual([urls]);
  expect(username).toMatch(/^9600:[0-9a-f-]+$/);
  expect(credential).toBe(createHmac('sha1', secret).update(username).digest('base64'));
  expect(getCallIceConfig(params).iceServers[0].username).not.toBe(username);
  expect(JSON.stringify(ice)).not.toContain(secret);
  expect(() => getCallIceConfig({ urls: 'turn:localhost:3478', secret, allowInsecureLoopback: true })).toThrow();
  expect(getCallIceConfig({ urls: 'turn:127.0.0.1:3478', secret, allowInsecureLoopback: true }).iceTransportPolicy).toBe('relay');
});
