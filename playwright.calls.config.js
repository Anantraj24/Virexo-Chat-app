import { defineConfig } from '@playwright/test';
import reconnect from './playwright.reconnect.config.js';

export default defineConfig({
  ...reconnect,
  testMatch: ['direct-calls.spec.js'],
  forbidOnly: true,
  webServer: [
    {
      command: 'node e2e/fixtures/startLocalSmokeApi.mjs',
      env: { NODE_ENV: 'test', VIREXO_SMOKE_API_PORT: '5589' },
      url: 'http://127.0.0.1:5589/health',
      timeout: 60_000,
    },
    reconnect.webServer,
  ],
});
