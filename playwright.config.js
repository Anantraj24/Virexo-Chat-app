import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['signup-login.spec.js', 'settings.spec.js', 'password-recovery.spec.js', 'presence.spec.js'],
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  timeout: 60_000,

  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath: process.env.VIREXO_CHROMIUM || undefined } },
    },
  ],

  webServer: [
    {
      command: 'node e2e/fixtures/startLocalSmokeApi.mjs',
      env: { NODE_ENV: 'test', CLIENT_URL: 'http://127.0.0.1:5173', ACCOUNT_CLOSURE_ENABLED: 'true' },
      url: 'http://127.0.0.1:5000/health',
      timeout: 60_000,
    },
    {
      command: 'node ../../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173 --strictPort',
      cwd: './apps/web',
      env: { VITE_API_URL: 'http://127.0.0.1:5000' },
      url: 'http://127.0.0.1:5173',
      timeout: 120_000,
    },
  ],
});
