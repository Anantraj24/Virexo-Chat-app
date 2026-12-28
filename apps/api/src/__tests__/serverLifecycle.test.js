import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { afterAll, describe, expect, it } from 'vitest';
import { assertDisposableDatabase } from './disposableDatabase.js';
import { createTestUser, prisma } from './testSetup.js';
import { env } from '../config/env.js';

afterAll(() => prisma.$disconnect());

describe('API server lifecycle', () => {
  it('shuts down cleanly on SIGTERM with an authenticated WebSocket open', async () => {
    assertDisposableDatabase({ nodeEnv: env.NODE_ENV, databaseUrl: env.DATABASE_URL });
    const { user, token } = await createTestUser();
    const entry = fileURLToPath(new URL('../index.js', import.meta.url));
    const server = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: '0',
        DATABASE_URL: env.DATABASE_URL,
        REDIS_URL: '',
        SOCKET_REDIS_URL: '',
        JWT_ACCESS_SECRET: env.JWT_ACCESS_SECRET,
        EMAIL_PROVIDER: 'console',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const closed = once(server, 'close');
    let log = '';
    let client;

    try {
      const port = await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.once('exit', (code) => reject(new Error(`API stopped before startup (${code})`)));
        server.stdout.on('data', (chunk) => {
          log += chunk.toString();
          const match = log.match(/Server running on port ([0-9]+)/);
          if (match) resolve(Number(match[1]));
        });
      });
      const url = `http://127.0.0.1:${port}`;
      expect((await fetch(`${url}/ready`, { signal: AbortSignal.timeout(3000) })).status).toBe(200);
      client = io(url, {
        autoConnect: false,
        auth: { token },
        transports: ['websocket'],
        reconnection: false,
        timeout: 3000,
      });
      const connected = new Promise((resolve, reject) => {
        client.once('connect', resolve);
        client.once('connect_error', reject);
      });
      client.connect();
      await connected;
      expect(client.connected).toBe(true);

      server.kill('SIGTERM');
      expect(await closed).toEqual([0, null]);
      expect(log).toContain('Transport and database closed.');
      expect(log).not.toContain('Cleanup deadline exceeded');
    } finally {
      client?.close();
      if (server.exitCode === null && server.signalCode === null) server.kill('SIGKILL');
      await closed.catch(() => {});
      await prisma.user.delete({ where: { id: user.id } });
    }
  }, 15000);
});
