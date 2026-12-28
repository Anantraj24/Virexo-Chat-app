import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const password = 'SyntheticPassword123!';
const suffix = () => randomUUID().slice(0, 8);

test('registers a local account and opens the signed-in inbox', async ({ page }) => {
  const username = `signup_${suffix()}`;
  await page.goto('/register');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Email Address', { exact: true }).fill(`${username}@example.test`);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL('http://127.0.0.1:5173/');
  await expect(page.getByRole('heading', { name: 'Open a conversation' })).toBeVisible();
});

test('signs into a fresh browser with a seeded local account and opens Settings', async ({ page, playwright }) => {
  const username = `login_${suffix()}`;
  const isolated = await playwright.request.newContext();
  try {
    const seeded = await isolated.post('http://127.0.0.1:5000/api/v1/auth/signup', {
      data: { username, email: `${username}@example.test`, password },
    });
    expect(seeded.status()).toBe(201);
  } finally {
    await isolated.dispose();
  }
  await page.goto('/login');
  await page.getByLabel('Username or Email').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Open a conversation' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Account & Preferences' })).toBeVisible();
});

test('leaves incomplete registration on the form without submitting it', async ({ page }) => {
  let submitted = false;
  page.on('request', (entry) => {
    if (entry.method() === 'POST' && new URL(entry.url()).pathname === '/api/v1/auth/signup') submitted = true;
  });
  await page.goto('/register');
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.getByLabel('Username', { exact: true })).toBeFocused();
  expect(submitted).toBe(false);
});
