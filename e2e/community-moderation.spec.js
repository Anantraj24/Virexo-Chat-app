import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const web = 'http://127.0.0.1:4178';

async function signup(context, kind) {
  const username = `moderation_${kind}_${randomUUID().slice(0, 6)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'ModerationFixture123!' },
  });
  expect(response.status()).toBe(201);
  const { data } = await response.json();
  return { username, headers: { Authorization: `Bearer ${data.accessToken}` } };
}

test('owner confirmation removes the active channel immediately and lifting a ban does not restore membership', async ({ browser }) => {
  const [owner, member] = await Promise.all(Array.from({ length: 2 }, () => browser.newContext({ baseURL: web })));
  try {
    const [a, b] = await Promise.all([signup(owner, 'owner'), signup(member, 'member')]);
    const created = await owner.request.post(`${api}/communities`, {
      headers: a.headers, data: { name: 'Community safety fixture', visibility: 'public' },
    });
    expect(created.status()).toBe(201);
    const { data: { community } } = await created.json();
    const channelResult = await owner.request.post(`${api}/communities/${community.id}/channels`, {
      headers: a.headers, data: { name: 'Safety discussion' },
    });
    expect(channelResult.status()).toBe(201);
    const { data: { channel } } = await channelResult.json();
    for (const path of [`/${community.id}/join`, `/${community.id}/channels/${channel.id}/join`]) {
      expect((await member.request.post(`${api}/communities${path}`, { headers: b.headers })).status()).toBe(200);
    }
    const [ownerPage, reader] = await Promise.all([owner.newPage(), member.newPage()]);
    await Promise.all([ownerPage.goto('/'), reader.goto(`/channels/${channel.id}`)]);
    await expect(reader.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await expect(reader.getByText('Connecting to chat…', { exact: true })).toHaveCount(0);

    await ownerPage.getByRole('button', { name: 'Communities', exact: true }).click();
    const dialog = ownerPage.getByRole('dialog', { name: 'Community directory' });
    await dialog.getByRole('button', { name: 'Members of Community safety fixture' }).click();
    await dialog.getByRole('button', { name: `Ban ${b.username}`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Confirm ban', exact: true }).click();
    await expect(dialog.getByText('Member removed and blocked from rejoining.')).toBeVisible();
    await expect(reader).toHaveURL(new RegExp(`${web}/$`));
    await expect(reader.getByRole('link', { name: 'Safety discussion' })).toHaveCount(0);
    const join = () => member.request.post(`${api}/communities/${community.id}/join`, { headers: b.headers });
    expect((await join()).status()).toBe(404);
    await dialog.getByRole('button', { name: 'Banned accounts', exact: true }).click();
    await dialog.getByRole('button', { name: `Lift ban for ${b.username}`, exact: true }).click();
    await expect(dialog.getByText('Ban lifted. Membership was not restored.')).toBeVisible();
    const oldChannel = await member.request.get(`${api}/conversations/${channel.id}`, { headers: b.headers });
    expect(oldChannel.status()).toBe(403);
    expect((await join()).status()).toBe(200);
  } finally { await Promise.all([owner.close(), member.close()]); }
});
