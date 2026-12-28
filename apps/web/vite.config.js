import process from 'node:process';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { anonymousShellPlugin } from './anonymousShellPlugin.js';

export default defineConfig(({ command, mode }) => ({
  plugins: [
    react(), tailwindcss(),
    command === 'build' && loadEnv(mode, process.cwd(), 'VITE_').VITE_ANONYMOUS_OFFLINE_SHELL === 'true' && anonymousShellPlugin(),
  ],
  server: {
    port: 5173,
    host: true,
  },
  test: {
    environment: 'jsdom',
    maxWorkers: 2,
    setupFiles: ['./src/setupTests.js'],
    globals: true,
  },
}));
