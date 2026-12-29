import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

const api = 'http://127.0.0.1:5000/api/v1';
const web = 'http://127.0.0.1:5173';

async function signUp(context, prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(response.status()).toBe(201);
  const { data } = await response.json();
  return { user: data.user, headers: { Authorization: `Bearer ${data.accessToken}` } };
}

test('chat header distinguishes online, recent last seen and hidden presence', async ({ browser }) => {
  const viewer = await browser.newContext({ baseURL: web });
  const peer = await browser.newContext({ baseURL: web });
  try {
    const [first, other] = await Promise.all([signUp(viewer, 'presence_a'), signUp(peer, 'presence_b')]);
    expect((await viewer.request.post(`${api}/conversations/direct`, {
      headers: first.headers, data: { recipientId: other.user.id },
    })).status()).toBe(201);
    const [page, otherPage] = await Promise.all([viewer.newPage(), peer.newPage()]);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await Promise.all([page.goto('/'), otherPage.goto('/')]);
    await page.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(other.user.username) }).click();
    const header = page.locator('.vx-chat-head');
    await expect(header.getByText('Online', { exact: true })).toBeVisible({ timeout: 20000 });

    // Closing the last socket must lead to a recent last-seen label, never "Online".
    await otherPage.close();
    await expect(header.getByText('Last seen just now', { exact: true })).toBeVisible({ timeout: 20000 });
    await expect(header.getByText('Online', { exact: true })).toHaveCount(0);
    const hidden = await peer.request.patch(`${api}/users/privacy`, {
      headers: other.headers, data: { showOnlineStatus: false, showLastSeen: false },
    });
    expect(hidden.status()).toBe(200);
    await expect(header.getByText(/Last seen/)).toHaveCount(0, { timeout: 20000 });
    await expect(header.getByText('Online', { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([viewer.close(), peer.close()]);
  }
});
