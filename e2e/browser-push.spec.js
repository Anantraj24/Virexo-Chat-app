import { createECDH, randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('enrolls only after explicit permission and revokes on request without contacting a provider', async ({ page }) => {
  const fixture = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(),
    expirationTime: null,
    keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: 'AAAAAAAAAAAAAAAAAAAAAA' },
  };
  await page.addInitScript((subscription) => {
    window.testPushCounters = { permission: 0, subscribe: 0, unsubscribe: 0 };
    // Isolated/headless Chromium may omit PushManager. Keep the real service worker
    // registration but substitute every browser provider operation.
    if (!window.Notification) window.Notification = class Notification {};
    if (!window.PushManager) window.PushManager = class PushManager {};
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' });
    Object.defineProperty(Notification, 'requestPermission', { configurable: true, value: async () => {
      window.testPushCounters.permission++;
      return 'granted';
    } });
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', { configurable: true, get: () => ({
      getSubscription: async () => ({
        toJSON: () => subscription,
        unsubscribe: async () => { window.testPushCounters.unsubscribe++; return true; },
      }),
      subscribe: async () => {
        window.testPushCounters.subscribe++;
        throw new Error('This test never reaches a push provider');
      },
    }) });
  }, fixture);

  const username = 'webpush_' + randomUUID().slice(0, 8);
  const response = await page.request.post('http://127.0.0.1:5589/api/v1/auth/signup', {
    data: { username, email: username + '@example.test', password: 'SyntheticPassword123!' },
  });
  expect(response.status()).toBe(201);
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  const enable = page.getByRole('button', { name: 'Enable for this browser' });
  await expect(enable).toBeEnabled();
  expect(await page.evaluate(() => window.testPushCounters.permission)).toBe(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  const created = page.waitForResponse((res) => res.url().endsWith('/api/v1/push/web/current') && res.request().method() === 'PUT');
  await enable.click();
  expect((await created).status()).toBe(200);
  await expect(page.getByText('This browser is registered for background notifications.')).toBeVisible();
  expect(await page.evaluate(() => window.testPushCounters)).toEqual({ permission: 1, subscribe: 0, unsubscribe: 0 });
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((reg) => new URL(reg.scope).pathname))).toEqual(['/push/']);

  await page.reload();
  await page.getByRole('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  const revoke = page.getByRole('button', { name: 'Turn off for this browser' });
  await expect(revoke).toBeEnabled();
  const removed = page.waitForResponse((res) => res.url().endsWith('/api/v1/push/web/current') && res.request().method() === 'DELETE');
  await revoke.click();
  expect((await removed).status()).toBe(204);
  await expect(page.getByText('Background notifications turned off for this login.')).toBeVisible();
  expect(await page.evaluate(() => window.testPushCounters)).toEqual({ permission: 0, subscribe: 0, unsubscribe: 1 });
  await expect(enable).toBeEnabled();
});
