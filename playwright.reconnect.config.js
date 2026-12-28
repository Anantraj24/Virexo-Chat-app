import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: ['community-polls.spec.js', 'community-threads.spec.js', 'community-moderation.spec.js', 'community-invitations.spec.js', 'direct-calls.spec.js', 'community-channels.spec.js', 'chat-reconnect.spec.js', 'draft-sync.spec.js', 'google-signin.spec.js', 'auth-reconnect.spec.js', 'outbox-signout.spec.js'],
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 35_000 },
  use: {
    baseURL: 'http://127.0.0.1:4178',
    launchOptions: {
      executablePath: process.env.VIREXO_CHROMIUM || undefined,
      args: [
        ...(process.env.VITE_PRIVATE_MEDIA_LOCAL === 'true' || process.env.VITE_DIRECT_CALLS_ENABLED === 'true'
          ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : []),
        ...(process.env.VIREXO_TEST_WEBRTC_LOOPBACK === 'true'
          ? ['--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns'] : []),
      ],
    },
  },
  webServer: {
    command: 'node ../../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4178 --strictPort',
    cwd: './apps/web',
    env: { VITE_API_URL: 'http://127.0.0.1:5589' },
    url: 'http://127.0.0.1:4178',
    timeout: 120_000,
  },
});
