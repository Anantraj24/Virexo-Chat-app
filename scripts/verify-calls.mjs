import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { localVerificationEnv } from './verification-env.mjs';

const env = {
  ...localVerificationEnv(process.env),
  CLIENT_URL: 'http://127.0.0.1:4178',
  VITE_API_URL: 'http://127.0.0.1:5589',
  DIRECT_CALLS_ENABLED: 'true',
  VITE_DIRECT_CALLS_ENABLED: 'true',
  VIREXO_TEST_WEBRTC_LOOPBACK: 'true',
  VIREXO_TEST_WEBRTC_RELAY: 'false',
};
const result = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test', '--config=playwright.calls.config.js',
], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
