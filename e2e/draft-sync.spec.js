import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const password = 'SyntheticPassword123!';
const enabled = process.env.VITE_DRAFT_SYNC_ENABLED === 'true';

async function signup(context, prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).data;
}

test('restores a private draft on a second device and protects a stale composer', async ({ browser }) => {
  test.skip(!enabled, 'Requires opt-in draft endpoints and web controls.');
  const baseURL = 'http://127.0.0.1:4178';
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  const peer = await browser.newContext({ baseURL });
  try {
    const [owner, other] = await Promise.all([signup(first, 'draftowner'), signup(peer, 'draftpeer')]);
    const secondSignIn = await second.request.post(`${api}/auth/login`, { data: { identifier: owner.user.username, password } });
    expect(secondSignIn.status()).toBe(200);
    const direct = await first.request.post(`${api}/conversations/direct`, {
      headers: { Authorization: `Bearer ${owner.accessToken}` }, data: { recipientId: other.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const a = await first.newPage();
    const b = await second.newPage();
    const c = await peer.newPage();
    await Promise.all([a.goto(`/dms/${id}`), b.goto(`/dms/${id}`), c.goto(`/dms/${id}`)]);
    await Promise.all([a, b, c].map((page) => expect(page.getByText('No saved draft.')).toBeVisible()));
    await a.getByRole('textbox', { name: 'Message' }).fill('A private draft for my other device');
    await a.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(a.getByText('Draft saved for your other devices.')).toBeVisible();

    const otherInput = b.getByRole('textbox', { name: 'Message' });
    await otherInput.fill('Unsaved text on device two');
    await b.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(b.getByText('Another device changed the draft. Refresh before saving again.')).toBeVisible();
    await expect(otherInput).toHaveValue('Unsaved text on device two');
    await b.getByRole('button', { name: 'Refresh draft' }).click();
    await expect(b.getByRole('button', { name: 'Use saved draft' })).toBeDisabled();
    await otherInput.fill('');
    await b.getByRole('button', { name: 'Use saved draft' }).click();
    await expect(otherInput).toHaveValue('A private draft for my other device');
    await c.getByRole('button', { name: 'Refresh draft' }).click();
    await expect(c.getByText('No saved draft.')).toBeVisible();
    await expect(c.getByRole('textbox', { name: 'Message' })).toHaveValue('');
    await expect(c.getByText('A private draft for my other device')).toHaveCount(0);
    await b.getByRole('button', { name: 'Clear saved draft' }).click();
    await expect(b.getByText('Saved draft cleared.')).toBeVisible();
    await a.getByRole('button', { name: 'Refresh draft' }).click();
    await expect(a.getByText('No saved draft.')).toBeVisible();
    await expect(a.getByRole('textbox', { name: 'Message' })).toHaveValue('A private draft for my other device');
  } finally {
    await Promise.all([first.close(), second.close(), peer.close()]);
  }
});

test('autosaves a draft, clears it only after an acknowledged send and holds stale edits', async ({ browser }) => {
  test.skip(!enabled, 'Requires opt-in draft endpoints and web controls.');
  const baseURL = 'http://127.0.0.1:4178';
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  const peer = await browser.newContext({ baseURL });
  try {
    const [owner, other] = await Promise.all([signup(first, 'autodraft'), signup(peer, 'autodraft_peer')]);
    const login = await second.request.post(`${api}/auth/login`, { data: { identifier: owner.user.username, password } });
    expect(login.status()).toBe(200);
    const direct = await first.request.post(`${api}/conversations/direct`, {
      headers: { Authorization: `Bearer ${owner.accessToken}` }, data: { recipientId: other.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const a = await first.newPage();
    const b = await second.newPage();
    await Promise.all([a.goto(`/dms/${id}`), b.goto(`/dms/${id}`)]);
    await Promise.all([a, b].map((page) => expect(page.getByText('No saved draft.')).toBeVisible()));
    const input = (page) => page.getByRole('textbox', { name: 'Message' });
    const toggle = (page) => page.getByRole('checkbox', { name: 'Autosave drafts in this chat' });
    const refresh = (page) => page.getByRole('button', { name: 'Refresh draft' }).click();
    await expect(toggle(a)).not.toBeChecked();
    await toggle(a).check();
    await input(a).fill('A draft that will be sent');
    await expect(a.getByText('Draft saved for your other devices.')).toBeVisible();
    await input(a).fill('');
    await refresh(b);
    await expect(b.getByText('A saved draft is available.')).toBeVisible();
    await a.getByRole('button', { name: 'Use saved draft' }).click();
    await input(a).press('Enter');
    await expect(a.getByText('Saved draft cleared.')).toBeVisible();
    await refresh(b);
    await expect(b.getByText('No saved draft.')).toBeVisible();
    await toggle(b).check();
    await second.setOffline(true);
    await expect(b.getByText('Reconnect to sync drafts.')).toBeVisible();
    await input(b).fill('Keep this newer local edit');
    await input(a).fill('New text on the first device');
    await expect(a.getByText('Draft saved for your other devices.')).toBeVisible();
    await second.setOffline(false);
    await expect(b.getByText('Another device changed the draft. Refresh before saving again.')).toBeVisible();
    await expect(toggle(b)).not.toBeChecked();
    await expect(input(b)).toHaveValue('Keep this newer local edit');
  } finally {
    await Promise.all([first.close(), second.close(), peer.close()]);
  }
});
