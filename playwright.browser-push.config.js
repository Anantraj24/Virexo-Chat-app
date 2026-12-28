import { defineConfig } from '@playwright/test';
import calls from './playwright.calls.config.js';

export default defineConfig({ ...calls, testMatch: ['browser-push.spec.js'] });
