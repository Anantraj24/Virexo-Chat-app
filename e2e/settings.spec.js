import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('opens settings using a real local session and signs out', async ({ page }) => {
  const username = `settings_${randomUUID().slice(0, 8)}`;
  const seeded = await page.request.post('http://127.0.0.1:5000/api/v1/auth/signup', {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(seeded.status()).toBe(201);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Account & Preferences' })).toBeVisible();
  await page.getByRole('button', { name: 'Privacy & Security' }).click();
  await expect(page.getByText('Privacy Controls', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login$/);
});
