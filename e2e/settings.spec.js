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

test('enforces new-chat privacy from real mobile settings and lets the sender retry after permission changes', async ({ browser }) => {
  const api = 'http://127.0.0.1:5000/api/v1';
  const baseURL = 'http://127.0.0.1:5173';
  const receiver = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const sender = await browser.newContext({ baseURL });
  const register = async (context, prefix) => {
    const username = `${prefix}_${randomUUID().slice(0, 8)}`;
    const signup = await context.request.post(`${api}/auth/signup`, {
      data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
    });
    expect(signup.status()).toBe(201);
    return username;
  };
  try {
    const [recipientName] = await Promise.all([register(receiver, 'dm_restrict'), register(sender, 'dm_sender')]);
    const receiverPage = await receiver.newPage();
    const senderPage = await sender.newPage();
    const errors = [];
    for (const p of [receiverPage, senderPage]) p.on('pageerror', error => errors.push(error.message));
    await receiverPage.goto('/settings');
    await receiverPage.getByRole('button', { name: 'Privacy & Security' }).click();
    const permission = receiverPage.getByRole('combobox', { name: 'Who can start a direct chat' });
    await expect(permission).toBeVisible();
    const save = async value => {
      await permission.selectOption(value);
      const saved = receiverPage.waitForResponse(response =>
        response.url().endsWith('/api/v1/users/privacy') && response.request().method() === 'PATCH');
      await receiverPage.getByRole('button', { name: 'Save Privacy Settings' }).click();
      const response = await saved;
      expect(response.status()).toBe(200);
      expect((await response.json()).data.privacySettings.allowDirectMessages).toBe(value);
    };
    await save('none');
    await expect(receiverPage.getByText('Privacy settings saved!')).toBeVisible();
    await senderPage.goto('/');
    await senderPage.getByRole('button', { name: 'New chat', exact: true }).first().click();
    await senderPage.getByPlaceholder('Search by username or display name...').fill(recipientName);
    await senderPage.getByRole('button', { name: new RegExp(`@${recipientName}`) }).click();
    await senderPage.getByRole('button', { name: 'Start Chat', exact: true }).click();
    await expect(senderPage.getByText('This account does not accept new direct chats from you.')).toBeVisible();
    await expect(senderPage.getByRole('heading', { name: 'New Direct Message' })).toBeVisible();
    await save('everyone');
    await senderPage.getByRole('button', { name: 'Start Chat', exact: true }).click();
    await expect(senderPage).toHaveURL(/\/dms\/[^/]+$/);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([receiver.close(), sender.close()]);
  }
});

test('group push requires an explicit saved preference and persists across settings refresh', async ({ page }) => {
  const username = `group_push_${randomUUID().slice(0, 8)}`;
  const seeded = await page.request.post('http://127.0.0.1:5000/api/v1/auth/signup', {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(seeded.status()).toBe(201);
  const open = async () => {
    await page.goto('/settings');
    await page.getByRole('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  };
  await open();
  const mode = page.getByRole('combobox', { name: 'Group and channel push alerts' });
  await expect(mode).toHaveValue('none');
  const save = async value => {
    await mode.selectOption(value);
    const saved = page.waitForResponse(response =>
      response.url().endsWith('/api/v1/users/notifications') && response.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Save Notification Preferences' }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    expect((await response.json()).data.notificationSettings.groupPushMode).toBe(value);
  };
  await save('mentions');
  await open();
  await expect(mode).toHaveValue('mentions');
  await save('none');
  await open();
  await expect(mode).toHaveValue('none');
});

test('closes only a confirmed synthetic account without automatically replaying a bad password', async ({ page }) => {
  const api = 'http://127.0.0.1:5000/api/v1';
  const username = `closure_${randomUUID().slice(0, 8)}`;
  const email = `${username}@example.test`;
  const password = 'SyntheticPassword123!';
  const created = await page.request.post(`${api}/auth/signup`, { data: { username, email, password } });
  expect(created.status()).toBe(201);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Privacy & Security' }).click();
  await page.getByRole('button', { name: 'Review account closure' }).click();
  const confirmation = page.getByLabel('Type CLOSE ACCOUNT');
  const passwordField = page.getByLabel('Current Virexo password');
  const submit = page.getByRole('button', { name: 'Close account permanently' });
  let closureRequests = 0;
  let refreshRequests = 0;
  page.on('request', request => {
    if (request.url() === `${api}/auth/close-account`) closureRequests++;
    if (request.url() === `${api}/auth/refresh`) refreshRequests++;
  });
  await expect(submit).toBeDisabled();
  await confirmation.fill('CLOSE ACCOUNT');
  await passwordField.fill('IncorrectFixturePassword');
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('No account was closed');
  await expect(passwordField).toHaveValue('');
  expect(closureRequests).toBe(1);
  expect(refreshRequests).toBe(0);
  await confirmation.fill('CLOSE ACCOUNT');
  await passwordField.fill(password);
  const response = page.waitForResponse(item => item.url() === `${api}/auth/close-account` && item.request().method() === 'POST');
  await submit.click();
  expect((await response).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  expect(closureRequests).toBe(2);
  const login = await page.request.post(`${api}/auth/login`, { data: { identifier: email, password } });
  expect(login.status()).toBe(401);
});

test('incoming-call push is explicitly saved and persists without changing group alerts', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const username = `call_push_${randomUUID().slice(0, 8)}`;
  const seeded = await page.request.post('http://127.0.0.1:5000/api/v1/auth/signup', {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(seeded.status()).toBe(201);
  const open = async () => {
    await page.goto('/settings');
    await page.getByRole('main').getByRole('button', { name: 'Notifications', exact: true }).click();
  };
  await open();
  for (const name of ['Profile & Account', 'Appearance', 'Privacy & Security', 'Notifications']) {
    const tab = page.getByRole('main').getByRole('button', { name, exact: true });
    const box = await tab.boundingBox();
    expect(box).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390.5);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const calls = page.getByRole('checkbox', { name: /Incoming call push alerts/i });
  const groups = page.getByRole('combobox', { name: 'Group and channel push alerts' });
  await expect(calls).not.toBeChecked();
  await expect(groups).toHaveValue('none');
  const save = async (enabled, groupMode) => {
    await calls.setChecked(enabled);
    if (groupMode) await groups.selectOption(groupMode);
    const saved = page.waitForResponse(response =>
      response.url().endsWith('/api/v1/users/notifications') && response.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Save Notification Preferences' }).click();
    const response = await saved;
    expect(response.status()).toBe(200);
    const settings = (await response.json()).data.notificationSettings;
    expect(settings.incomingCallPush).toBe(enabled);
    expect(settings.groupPushMode).toBe('mentions');
  };
  await save(true, 'mentions');
  await open();
  await expect(calls).toBeChecked();
  await expect(groups).toHaveValue('mentions');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.VIREXO_SETTINGS_SCREENSHOTS) {
    await calls.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.VIREXO_SETTINGS_SCREENSHOTS}/incoming-call-settings-390.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.VIREXO_SETTINGS_SCREENSHOTS) await page.screenshot({ path: `${process.env.VIREXO_SETTINGS_SCREENSHOTS}/incoming-call-settings-1440.png` });
  await save(false);
  await open();
  await expect(calls).not.toBeChecked();
  await expect(groups).toHaveValue('mentions');
});
