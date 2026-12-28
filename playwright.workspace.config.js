import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['workspace-layout.spec.js', 'message-outbox.spec.js', 'history-cache.spec.js'],
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: {
    baseURL: 'http://127.0.0.1:4177',
    reducedMotion: 'reduce',
    launchOptions: { executablePath: process.env.VIREXO_CHROMIUM || undefined },
  },
  webServer: {
    command: 'node ../../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4177 --strictPort',
    cwd: './apps/web',
    env: { VITE_API_URL: 'http://127.0.0.1:4177' },
    url: 'http://127.0.0.1:4177',
    timeout: 120_000,
  },
});
