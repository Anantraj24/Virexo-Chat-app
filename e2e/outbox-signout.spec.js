import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const password = 'SyntheticPassword123!';

async function createAccount(context, prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).data.user;
}

test('explicit sign-out can keep or discard only that account’s queued messages', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const ctx = await browser.newContext({ baseURL });
  try {
    const signedOut = await createAccount(ctx, 'outbox_b');
    const current = await createAccount(ctx, 'outbox_a');
    const page = await ctx.newPage();
    await page.route('**/api/v1/messages', (route) => route.request().method() === 'POST'
      ? route.fulfill({ status: 403, json: { success: false, error: { code: 'NOT_A_MEMBER', message: 'Fixture refuses replay' } } })
      : route.continue());
    await page.goto('/settings');
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
    await expect(signOut).toBeVisible();
    await page.evaluate(async (accounts) => {
      const { queueTextMessage } = await import('/src/lib/messageOutbox.js');
      for (const account of accounts) await queueTextMessage(account, {
        idempotencyKey: `local-${account}`, conversationId: 'synthetic-room', content: 'An unsent sample',
      });
    }, [current.id, signedOut.id]);
    const counts = () => page.evaluate(async (accounts) => {
      const { countAccountOutbox } = await import('/src/lib/messageOutbox.js');
      return Promise.all(accounts.map((account) => countAccountOutbox(account)));
    }, [current.id, signedOut.id]);

    await signOut.click();
    const dialog = page.getByRole('dialog', { name: 'Unsent messages on this device' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await counts()).toEqual([1, 1]);

    await page.route('**/api/v1/auth/logout', (route) => route.fulfill({
      status: 503, json: { success: false, error: { code: 'DOWN', message: 'Fixture outage' } },
    }));
    await signOut.click();
    await dialog.getByRole('button', { name: 'Discard local queue and sign out' }).click();
    await expect(page.getByText('Could not end the session. Your queued messages are unchanged.')).toBeVisible();
    expect(await counts()).toEqual([1, 1]);
    await page.unroute('**/api/v1/auth/logout');

    await dialog.getByRole('button', { name: 'Keep queue and sign out' }).click();
    await expect(page).toHaveURL(baseURL + '/login');
    await expect.poll(counts).toEqual([1, 1]);
    const resumed = await ctx.request.post(`${api}/auth/login`, { data: { identifier: current.username, password } });
    expect(resumed.status()).toBe(200);
    await page.goto('/settings');
    await signOut.click();
    await dialog.getByRole('button', { name: 'Discard local queue and sign out' }).click();
    await expect(page).toHaveURL(baseURL + '/login');
    await expect.poll(counts).toEqual([0, 1]);
  } finally {
    await ctx.close();
  }
});
