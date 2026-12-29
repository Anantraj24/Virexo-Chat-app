import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const web = 'http://127.0.0.1:4178';

test('opens only direct replies in a channel thread and sends a real reply from its dialog', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: web });
  try {
    const username = `thread_${randomUUID().slice(0, 8)}`;
    const post = async (path, data, headers = {}) => {
      const response = await context.request.post(api + path, { data, headers });
      expect(response.status()).toBe(201);
      return (await response.json()).data;
    };
    const user = await post('/auth/signup', { username, email: `${username}@example.test`, password: 'ThreadFixtureOnly123!' });
    const headers = { Authorization: `Bearer ${user.accessToken}` };
    const { community } = await post('/communities', { name: 'Book club thread fixture', visibility: 'public' }, headers);
    const { channel } = await post(`/communities/${community.id}/channels`, { name: 'Book club discussion' }, headers);
    const send = (content, replyTo) => post('/messages', { conversationId: channel.id, content, ...(replyTo && { replyTo }) }, headers);
    const { message: root } = await send('Which chapter first?');
    const { message: first } = await send('Chapter two.', root.id);
    await send('Embedded nested reply.', first.id);
    await send('This is separate.');
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`/channels/${channel.id}`);
    const parent = page.locator(`#message-${root.id}`);
    async function open() {
      await parent.getByRole('button', { name: 'Message actions' }).click();
      await parent.getByRole('button', { name: 'View thread' }).click();
      return page.getByRole('dialog', { name: 'Thread' });
    }
    let dialog = await open();
    await expect(dialog.getByText('Which chapter first?', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Chapter two.', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Embedded nested reply.', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('This is separate.', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Reply in chat' }).click();
    const composer = page.getByRole('textbox', { name: 'Message' });
    await composer.fill('Chapter three also works.');
    await composer.press('Enter');
    await expect(page.getByText('Chapter three also works.', { exact: true })).toBeVisible();
    dialog = await open();
    await expect(dialog.getByText('Chapter three also works.', { exact: true })).toBeVisible();
    const reader = await browser.newContext({ baseURL: web });
    try {
      const memberName = `reader_${randomUUID().slice(0, 8)}`;
      const signup = await reader.request.post(api + '/auth/signup', {
        data: { username: memberName, email: `${memberName}@example.test`, password: 'ThreadFixtureOnly123!' },
      });
      expect(signup.status()).toBe(201);
      const { accessToken } = (await signup.json()).data;
      const memberAuth = { Authorization: `Bearer ${accessToken}` };
      const join = (path) => reader.request.post(api + path, { data: {}, headers: memberAuth });
      expect((await join(`/communities/${community.id}/join`)).status()).toBe(200);
      expect((await join(`/communities/${community.id}/channels/${channel.id}/join`)).status()).toBe(200);
      const memberPage = await reader.newPage();
      memberPage.on('pageerror', (error) => errors.push(error.message));
      await memberPage.goto(`/channels/${channel.id}`);
      const memberRoot = memberPage.locator(`#message-${root.id}`);
      await memberRoot.getByRole('button', { name: 'Message actions' }).click();
      await memberRoot.getByRole('button', { name: 'View thread' }).click();
      const memberDialog = memberPage.getByRole('dialog', { name: 'Thread' });
      await expect(memberDialog.getByText('Chapter three also works.', { exact: true })).toBeVisible();
      await memberPage.bringToFront();
      await send('Chapter four, from another session.', root.id);
      await expect(memberDialog.getByText('Chapter four, from another session.', { exact: true })).toBeVisible({ timeout: 12000 });
    } finally {
      await reader.close();
    }
    await page.bringToFront();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
