import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const password = 'SyntheticPassword123!';

async function mockBrowserSdk(context) {
  await context.route('https://accounts.google.com/gsi/client', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `
      window.google = {accounts: {id: {
        initialize(options) { this.options = options; },
        renderButton(host) {
          const node = document.createElement('button');
          node.type = 'button';
          node.textContent = 'Continue with Google';
          node.onclick = () => this.options.callback({credential: 'virexo-test-only.' + this.options.nonce});
          host.appendChild(node);
        }
      }}};
    `,
  }));
}

test('links and signs in through the web UI with synthetic Google browser and server providers', async ({ browser }) => {
  test.skip(process.env.VIREXO_GOOGLE_BROWSER_FIXTURE !== 'true', 'Requires the local Google test providers.');
  const baseURL = 'http://127.0.0.1:4178';
  const owner = await browser.newContext({ baseURL });
  const newDevice = await browser.newContext({ baseURL });
  const afterUnlink = await browser.newContext({ baseURL });
  try {
    await Promise.all([mockBrowserSdk(owner), mockBrowserSdk(newDevice), mockBrowserSdk(afterUnlink)]);
    const username = 'browserlink_' + randomUUID().slice(0, 8);
    const created = await owner.request.post(`${api}/auth/signup`, {
      data: { username, email: `${username}@example.test`, password },
    });
    expect(created.status()).toBe(201);
    const settings = await owner.newPage();
    await settings.goto('/settings');
    await settings.getByRole('button', { name: 'Privacy & Security' }).click();
    await settings.getByLabel('Confirm your Virexo password').fill(password);
    await settings.getByRole('button', { name: 'Start linking Google' }).click();
    await settings.getByRole('button', { name: 'Continue with Google' }).click();
    await expect(settings.getByText('Google account linked.')).toBeVisible();
    const login = await newDevice.newPage();
    await login.goto('/login');
    await expect(login.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    await login.getByRole('button', { name: 'Use Google sign-in' }).click();
    await login.getByRole('button', { name: 'Continue with Google' }).click();
    await expect(login).toHaveURL(baseURL + '/');
    await expect(login.getByRole('heading', { name: 'Open a conversation' })).toBeVisible();
    const state = await newDevice.request.post(`${api}/auth/refresh`);
    expect(state.status()).toBe(200);
    const { data: { accessToken } } = await state.json();
    const profile = await newDevice.request.get(`${api}/auth/me`, { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(profile.status()).toBe(200);
    expect((await profile.json()).data.user.username).toBe(username);

    await settings.getByLabel('Confirm your Virexo password').fill('wrong-password');
    await settings.getByRole('button', { name: 'Disconnect Google' }).click();
    await expect(settings.getByRole('alert')).toContainText('Confirm your current password');
    await settings.getByLabel('Confirm your Virexo password').fill(password);
    await settings.getByRole('button', { name: 'Disconnect Google' }).click();
    await expect(settings.getByText('Google account disconnected.')).toBeVisible();
    await settings.reload();
    await settings.getByRole('button', { name: 'Privacy & Security' }).click();
    await expect(settings.getByRole('button', { name: 'Start linking Google' })).toBeVisible();
    expect((await newDevice.request.post(`${api}/auth/refresh`)).status()).toBe(200);
    const rejected = await afterUnlink.newPage();
    await rejected.goto('/login');
    await rejected.getByRole('button', { name: 'Use Google sign-in' }).click();
    await rejected.getByRole('button', { name: 'Continue with Google' }).click();
    await expect(rejected.getByRole('alert')).toContainText('Could not sign in with Google');
    await rejected.getByLabel('Username or Email').fill(username);
    await rejected.getByLabel('Password', { exact: true }).fill(password);
    await rejected.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(rejected).toHaveURL(baseURL + '/');
  } finally {
    await Promise.all([owner.close(), newDevice.close(), afterUnlink.close()]);
  }
});
