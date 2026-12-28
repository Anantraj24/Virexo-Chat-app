import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';

async function register(context, label) {
  const username = `space_${label}_${randomUUID().slice(0, 8)}`;
  const res = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(res.status()).toBe(201);
  const { data } = await res.json();
  return { Authorization: `Bearer ${data.accessToken}` };
}

test('community members can join a published channel and read a live owner announcement', async ({ browser }) => {
  const contexts = await Promise.all(Array.from({ length: 3 }, () => browser.newContext({ baseURL: 'http://127.0.0.1:4178' })));
  try {
    const [owner, reader, outsider] = contexts;
    const ownerHeaders = await register(owner, 'owner');
    await register(reader, 'reader');
    await register(outsider, 'outsider');
    const created = await owner.request.post(`${api}/communities`, {
      headers: ownerHeaders, data: { name: 'Release room', visibility: 'public' },
    });
    expect(created.status()).toBe(201);
    const { data: { community: { id } } } = await created.json();
    const privateSpace = await owner.request.post(`${api}/communities`, {
      headers: ownerHeaders, data: { name: 'Owners only' },
    });
    expect(privateSpace.status()).toBe(201);
    const [ownerPage, readerPage, outsiderPage] = await Promise.all(contexts.map((context) => context.newPage()));
    const errors = [];
    for (const page of [ownerPage, readerPage, outsiderPage]) page.on('pageerror', (error) => errors.push(error.message));
    await Promise.all([ownerPage, readerPage, outsiderPage].map((page) => page.goto('/')));
    await ownerPage.getByRole('button', { name: 'Communities', exact: true }).click();
    const controls = ownerPage.getByRole('dialog', { name: 'Community directory' });
    await controls.getByRole('button', { name: 'Channels in Release room' }).click();
    await controls.getByLabel('Channel name').fill('Build news');
    await controls.getByLabel('Announcements only').check();
    const saved = ownerPage.waitForResponse((res) => res.url().endsWith(`/${id}/channels`) && res.request().method() === 'POST');
    await controls.getByRole('button', { name: 'Create channel' }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const { data: { channel: { id: channelId } } } = await response.json();
    await controls.getByRole('button', { name: 'Open Build news' }).click();
    await expect(ownerPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();

    await outsiderPage.getByRole('button', { name: 'Communities', exact: true }).click();
    const publicView = outsiderPage.getByRole('dialog', { name: 'Community directory' });
    await expect(publicView.getByText('Release room', { exact: true })).toBeVisible();
    await expect(publicView.getByText('Owners only', { exact: true })).toHaveCount(0);
    await expect(publicView.getByRole('button', { name: 'Channels in Release room' })).toHaveCount(0);

    await readerPage.getByRole('button', { name: 'Communities', exact: true }).click();
    const list = readerPage.getByRole('dialog', { name: 'Community directory' });
    await list.getByRole('button', { name: 'Join Release room' }).click();
    await list.getByRole('button', { name: 'Channels in Release room' }).click();
    await expect(list.getByLabel('Channel name')).toHaveCount(0);
    await list.getByRole('button', { name: 'Join Build news' }).click();
    await expect(readerPage).toHaveURL(new RegExp(`/channels/${channelId}$`));
    await expect(readerPage.getByText('Only the owner or admins can post announcements.', { exact: true })).toBeVisible();
    await ownerPage.getByRole('textbox', { name: 'Message' }).fill('The local build is ready.');
    await ownerPage.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(readerPage.getByText('The local build is ready.', { exact: true })).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
