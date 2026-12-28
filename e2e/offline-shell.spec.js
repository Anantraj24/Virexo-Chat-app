import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test } from '@playwright/test';

test('opens only an anonymous shell offline and restores the original protected route once connected', async () => {
  test.skip(process.env.VITE_ANONYMOUS_OFFLINE_SHELL !== 'true', 'Requires a production build with the anonymous shell explicitly enabled.');
  const baseURL = 'http://127.0.0.1:4178';
  const profile = await mkdtemp(join(tmpdir(), 'virexo-cold-shell-'));
  const options = { baseURL, executablePath: process.env.VIREXO_CHROMIUM || undefined };
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, options);
    const username = 'cachedshell_' + randomUUID().slice(0, 8);
    const seeded = await context.request.post('http://127.0.0.1:5589/api/v1/auth/signup', {
      data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
    });
    expect(seeded.status()).toBe(201);
    const first = context.pages()[0] ?? await context.newPage();
    await first.goto('/settings');
    await expect(first.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect.poll(() => first.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cachedPaths = await first.evaluate(async () => {
      const name = (await caches.keys()).find((key) => key.startsWith('virexo-anonymous-shell-'));
      const cache = await caches.open(name);
      return (await cache.keys()).map((request) => new URL(request.url).pathname);
    });
    expect(cachedPaths).toContain('/index.html');
    expect(cachedPaths.length).toBeGreaterThan(2);
    expect(cachedPaths.every((path) => path === '/index.html' || path.startsWith('/assets/'))).toBe(true);
    await context.close();
    context = null;

    context = await chromium.launchPersistentContext(profile, options);
    await context.setOffline(true);
    const reopened = context.pages()[0] ?? await context.newPage();
    await reopened.goto('/settings');
    await expect(reopened.getByRole('heading', { name: 'Can’t reach Virexo' })).toBeVisible();
    await expect(reopened.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
    await expect(reopened.getByText(username, { exact: true })).toHaveCount(0);
    await expect(reopened).toHaveURL(baseURL + '/settings');

    await context.setOffline(false);
    await expect(reopened.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect(reopened).toHaveURL(baseURL + '/settings');
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
