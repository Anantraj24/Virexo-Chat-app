import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'offline-shell.spec.js',
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 35_000 },
  webServer: {
    command: 'node ../../node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4178 --strictPort',
    cwd: './apps/web',
    url: 'http://127.0.0.1:4178',
    timeout: 120_000,
  },
});
