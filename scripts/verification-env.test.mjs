import assert from 'node:assert/strict';
import test from 'node:test';
import { URL } from 'node:url';
import { localVerificationEnv } from './verification-env.mjs';

const localDatabase = 'postgresql://fixture@127.0.0.1:55439/virexo_test';

test('rejects remote or non-test database targets before starting a worker', () => {
  for (const url of [
    undefined, 'postgresql://fixture@example.test/virexo_test',
    'postgresql://fixture@localhost/virexo', localDatabase + '?schema=production',
  ]) {
    assert.throws(() => localVerificationEnv({ DATABASE_URL: url }), /local virexo_test/);
  }
});

test('uses only local providers without mutating the caller environment', () => {
  const inherited = {
    DATABASE_URL: localDatabase, NODE_ENV: 'production',
    CLIENT_URL: 'https://example.test', VITE_API_URL: 'https://api.example.test',
    EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'synthetic-placeholder',
    GOOGLE_SIGN_IN_ENABLED: 'true', GOOGLE_CLIENT_ID: 'synthetic-placeholder',
    DIRECT_CALLS_ENABLED: 'true', VITE_DIRECT_CALLS_ENABLED: 'true',
    CALL_TURN_URLS: 'turns:relay.example.test:5349', CALL_TURN_SECRET: 'synthetic-placeholder',
    PUSH_DEVICE_REGISTRATION_ENABLED: 'true', PUSH_REGISTRY_KEY: 'synthetic-placeholder',
    VIREXO_SMOKE_PRIVATE_MEDIA: 'true',
    PUSH_WAKE_QUEUE_ENABLED: 'true', PUSH_DELIVERY_ENABLED: 'true', PUSH_FCM_PROJECT_ID: 'synthetic-placeholder',
    PRIVATE_MEDIA_CLOUD_ENABLED: 'true', CLOUDINARY_URL: 'synthetic-placeholder',
    CLOUDINARY_CLOUD_NAME: 'synthetic-placeholder', CLOUDINARY_API_SECRET: 'synthetic-placeholder',
    REDIS_URL: 'rediss://redis.example.test', SOCKET_REDIS_URL: 'rediss://redis.example.test',
    JWT_ACCESS_SECRET: 'synthetic-placeholder', JWT_REFRESH_SECRET: 'synthetic-placeholder',
    VIREXO_CHROMIUM: '/tmp/test-browser', PATH: '/usr/bin',
  };
  const env = localVerificationEnv(inherited);
  assert.equal(env.DATABASE_URL, localDatabase);
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(env.EMAIL_PROVIDER, 'console');
  assert.equal(env.GOOGLE_SIGN_IN_ENABLED, 'false');
  assert.equal(env.PRIVATE_MEDIA_CLOUD_ENABLED, 'false');
  assert.equal(env.DIRECT_CALLS_ENABLED, 'false');
  assert.equal(env.VITE_DIRECT_CALLS_ENABLED, 'false');
  assert.equal(env.PUSH_DEVICE_REGISTRATION_ENABLED, 'false');
  assert.equal(env.PUSH_WAKE_QUEUE_ENABLED, 'false');
  assert.equal(env.PUSH_DELIVERY_ENABLED, 'false');
  assert.equal(env.VIREXO_SMOKE_PRIVATE_MEDIA, 'false');
  for (const key of [
    'CALL_TURN_URLS', 'CALL_TURN_SECRET', 'PUSH_REGISTRY_KEY', 'PUSH_FCM_PROJECT_ID', 'BREVO_API_KEY', 'GOOGLE_CLIENT_ID', 'CLOUDINARY_URL', 'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_SECRET', 'REDIS_URL', 'SOCKET_REDIS_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET',
  ]) assert.equal(env[key], '');
  assert.equal(new URL(env.VITE_API_URL).hostname, '127.0.0.1');
  assert.equal(env.PATH, inherited.PATH);
  assert.equal(env.VIREXO_CHROMIUM, inherited.VIREXO_CHROMIUM);
  assert.equal(inherited.CALL_TURN_URLS, 'turns:relay.example.test:5349');
  assert.equal(inherited.REDIS_URL, 'rediss://redis.example.test');
});
