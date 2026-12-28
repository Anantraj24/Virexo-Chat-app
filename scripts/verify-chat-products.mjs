import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { localVerificationEnv } from './verification-env.mjs';

const env = {
  ...localVerificationEnv(process.env),
  CLIENT_URL: 'http://127.0.0.1:4178',
  VITE_API_URL: 'http://127.0.0.1:5589',
  VIREXO_SMOKE_PRIVATE_MEDIA: 'true',
  VITE_PRIVATE_MEDIA_LOCAL: 'true',
  COMMUNITIES_ENABLED: 'true',
  VITE_COMMUNITIES_ENABLED: 'true',
  GROUP_INVITES_ENABLED: 'true',
  VITE_GROUP_INVITES_ENABLED: 'true',
  SAVED_MESSAGES_ENABLED: 'true',
  VITE_SAVED_MESSAGES_ENABLED: 'true',
  VITE_PRIVATE_TEXT_HISTORY: 'true',
};
const result = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test', '--config=playwright.chat-products.config.js',
], { env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
