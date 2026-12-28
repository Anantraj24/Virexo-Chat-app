import { defineConfig } from '@playwright/test';
import calls from './playwright.calls.config.js';

export default defineConfig({
  ...calls,
  testMatch: [
    'chat-reconnect.spec.js',
    'community-channels.spec.js',
    'community-invitations.spec.js',
    'community-moderation.spec.js',
    'community-polls.spec.js',
    'community-threads.spec.js',
  ],
});
