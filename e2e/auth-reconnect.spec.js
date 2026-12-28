import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('restores the original route after the API returns without displaying private UI early', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const ctx = await browser.newContext({ baseURL });
  try {
    const username = 'restore_' + randomUUID().slice(0, 8);
    const signup = await ctx.request.post('http://127.0.0.1:5589/api/v1/auth/signup', {
      data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
    });
    expect(signup.status()).toBe(201);
    const page = await ctx.newPage();
    let available = false;
    await page.route('**/api/v1/auth/refresh', (route) => available ? route.continue() : route.abort('internetdisconnected'));
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Can’t reach Virexo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(baseURL + '/settings');
    available = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
    await expect(page).toHaveURL(baseURL + '/settings');
  } finally {
    await ctx.close();
  }
});
