import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { assertDisposableDatabase } from '../apps/api/src/__tests__/disposableDatabase.js';

const api = 'http://127.0.0.1:5000/api/v1';
const password = 'SyntheticPassword123!';
const newPassword = 'NewSyntheticPassword456!';

test('mobile password recovery resets a synthetic account without affecting another account', async ({ browser }) => {
  assertDisposableDatabase({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL });
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const owner = await browser.newContext();
  const peer = await browser.newContext();
  const recovery = await browser.newContext({ baseURL: 'http://127.0.0.1:5173', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const suffix = randomUUID().slice(0, 8);
    const email = `recovery_${suffix}@example.test`;
    const signup = await owner.request.post(`${api}/auth/signup`, { data: { username: `recovery_${suffix}`, email, password } });
    expect(signup.status()).toBe(201);
    const { data } = await signup.json();
    const other = await peer.request.post(`${api}/auth/signup`, { data: { username: `peer_${suffix}`, email: `peer_${suffix}@example.test`, password } });
    expect(other.status()).toBe(201);

    const page = await recovery.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto('/forgot-password');
    await page.getByLabel('Email Address').fill(email);
    await page.getByRole('button', { name: 'Send Reset Link' }).click();
    await expect(page.getByRole('status')).toContainText('If the account is eligible');
    // The console adapter never logs raw reset tokens. Seed a known credential only into
    // the disposable synthetic account to exercise the browser link; API mailbox tests
    // separately exercise the actual delivered random credential.
    const token = randomBytes(32).toString('hex');
    const hash = createHash('sha256').update(token).digest('hex');
    const seeded = await db.query('UPDATE "User" SET "passwordResetToken"=$1, "passwordResetExpires"=NOW()+interval \'5 minutes\' WHERE "id"=$2 AND "email"=$3', [hash, data.user.id, email]);
    expect(seeded.rowCount).toBe(1);
    await page.goto(`/reset-password?token=${token}`);
    await page.getByLabel('New Password', { exact: true }).fill(newPassword);
    await page.getByLabel('Confirm New Password').fill(newPassword);
    await page.getByRole('button', { name: 'Reset Password' }).click();
    await expect(page.getByRole('heading', { name: 'Password Reset Complete' })).toBeVisible();
    expect((await owner.request.post(`${api}/auth/refresh`)).status()).toBe(401);
    expect((await peer.request.post(`${api}/auth/refresh`)).status()).toBe(200);
    await page.getByRole('link', { name: 'Sign In with New Password' }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Username or Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(newPassword);
    await expect(page.getByLabel('Username or Email')).toHaveValue(email);
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue(newPassword);
    const [loggedIn] = await Promise.all([
      page.waitForResponse(response => response.url() === `${api}/auth/login` && response.request().method() === 'POST'),
      page.getByRole('button', { name: 'Sign In', exact: true }).click(),
    ]);
    expect(loggedIn.status()).toBe(200);
    await expect(page).toHaveURL('http://127.0.0.1:5173/');
    await expect(page.getByRole('navigation', { name: 'Conversations' })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await Promise.all([owner.close(), peer.close(), recovery.close()]);
    await db.end();
  }
});
