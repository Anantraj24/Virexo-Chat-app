import { spawnSync } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import process from 'node:process';
import { localVerificationEnv } from './verification-env.mjs';

const env = {
  ...localVerificationEnv(process.env),
  CLIENT_URL: 'http://127.0.0.1:4178',
  VITE_API_URL: 'http://127.0.0.1:5589',
  VITE_WEB_PUSH_ENABLED: 'true',
  WEB_PUSH_REGISTRATION_ENABLED: 'true',
  WEB_PUSH_REGISTRY_KEY: randomBytes(32).toString('base64'),
  WEB_PUSH_VAPID_PUBLIC_KEY: createECDH('prime256v1').generateKeys().toString('base64url'),
};
const contracts = spawnSync(process.execPath, [
  '--test', 'scripts/browser-push-worker.test.mjs', 'scripts/browser-push-permission.test.mjs',
], { env, stdio: 'inherit' });
if (contracts.error) throw contracts.error;
if (contracts.status !== 0) process.exit(contracts.status ?? 1);

const result = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test', '--config=playwright.browser-push.config.js',
], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
