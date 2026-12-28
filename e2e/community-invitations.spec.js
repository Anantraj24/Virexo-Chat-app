import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const browserOrigin = 'http://127.0.0.1:4178';

async function account(context, kind) {
  const username = `invite_${kind}_${randomUUID().slice(0, 7)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'InvitationFixtureOnly123!' },
  });
  expect(response.status()).toBe(201);
  const { data } = await response.json();
  return { username, headers: { Authorization: `Bearer ${data.accessToken}` } };
}

test('private community invitation works for the exact signed-in recipient and never lists the space to an outsider', async ({ browser }) => {
  const clients = await Promise.all(Array.from({ length: 3 }, () => browser.newContext({ baseURL: browserOrigin })));
  try {
    const [owner, invitee, outsider] = clients;
    const [a, b] = await Promise.all([account(owner, 'owner'), account(invitee, 'friend'), account(outsider, 'other')]);
    const created = await owner.request.post(`${api}/communities`, {
      headers: a.headers, data: { name: 'Book club fixture' },
    });
    expect(created.status()).toBe(201);
    const pages = await Promise.all(clients.map((c) => c.newPage()));
    const errors = [];
    for (const page of pages) page.on('pageerror', (error) => errors.push(error.message));
    await Promise.all(pages.map((page) => page.goto('/')));
    const [ownerDialog, friendDialog, outsiderDialog] = await Promise.all(pages.map(async (page) => {
      await page.getByRole('button', { name: 'Communities', exact: true }).click();
      return page.getByRole('dialog', { name: 'Community directory' });
    }));
    await ownerDialog.getByRole('button', { name: 'Invitations for Book club fixture' }).click();
    await ownerDialog.getByLabel('Recipient username').fill(b.username);
    await ownerDialog.getByRole('button', { name: 'Create invitation' }).click();
    const code = ownerDialog.getByLabel('Community invitation code');
    await expect(code).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
    const secret = await code.inputValue();
    await outsiderDialog.getByText('Join a private community', { exact: true }).click();
    await outsiderDialog.getByLabel('Invitation code', { exact: true }).fill(secret);
    await outsiderDialog.getByRole('button', { name: 'Accept community invitation' }).click();
    await expect(outsiderDialog.getByRole('alert')).toHaveText('This invitation is not available. Check the code and the signed-in account.');
    await expect(outsiderDialog.getByText('Book club fixture', { exact: true })).toHaveCount(0);
    await friendDialog.getByText('Join a private community', { exact: true }).click();
    await friendDialog.getByLabel('Invitation code', { exact: true }).fill(secret);
    await friendDialog.getByRole('button', { name: 'Accept community invitation' }).click();
    await expect(friendDialog.getByText('Book club fixture', { exact: true })).toBeVisible();
    await expect(friendDialog.getByText('No channels yet.', { exact: true })).toBeVisible();
    await expect(friendDialog.getByRole('button', { name: 'Invitations for Book club fixture' })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await Promise.all(clients.map((client) => client.close())); }
});
