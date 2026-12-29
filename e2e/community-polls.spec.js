import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const web = 'http://127.0.0.1:4178';

test('owner creates an announcement-channel poll, a member votes, and closing freezes results', async ({ browser }) => {
  const contexts = await Promise.all([browser.newContext({ baseURL: web }), browser.newContext({ baseURL: web })]);
  try {
    const [owner, member] = contexts;
    const post = async (ctx, path, data, headers = {}, status = 201) => {
      const result = await ctx.request.post(api + path, { data, headers });
      expect(result.status()).toBe(status);
      return (await result.json()).data;
    };
    const login = async (ctx) => {
      const name = `poll_${randomUUID().slice(0, 8)}`;
      const { accessToken } = await post(ctx, '/auth/signup', {
        username: name, email: `${name}@example.test`, password: 'PollFixtureOnly123!',
      });
      return { Authorization: `Bearer ${accessToken}` };
    };
    const [a, b] = await Promise.all(contexts.map(login));
    const { community } = await post(owner, '/communities', { name: 'Debate fixture', visibility: 'public' }, a);
    await post(member, `/communities/${community.id}/join`, {}, b, 200);
    const { channel } = await post(owner, `/communities/${community.id}/channels`, { name: 'News', announcementOnly: true }, a);
    await post(member, `/communities/${community.id}/channels/${channel.id}/join`, {}, b, 200);

    const [creator, voter] = await Promise.all(contexts.map((context) => context.newPage()));
    const errors = [];
    for (const page of [creator, voter]) {
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`/channels/${channel.id}`);
      await page.getByRole('button', { name: 'Channel polls', exact: true }).click();
    }
    const create = creator.getByRole('dialog', { name: 'Channel polls' });
    const select = voter.getByRole('dialog', { name: 'Channel polls' });
    await create.getByText('Create a poll', { exact: true }).click();
    await create.getByLabel('Question', { exact: true }).fill('Next meeting?');
    await create.getByLabel('Options (one per line)').fill('Monday\nFriday');
    await create.getByRole('button', { name: 'Create poll', exact: true }).click();
    await expect(create.getByRole('heading', { name: 'Next meeting?' })).toBeVisible();
    await expect(select.getByText('Create a poll', { exact: true })).toHaveCount(0);
    await voter.bringToFront();
    const original = select.getByRole('button', { name: 'Friday 0 votes' });
    await expect(original).toBeVisible({ timeout: 12000 });
    // Hold a real GET response, then deliver it after the vote has succeeded.
    const pollList = `**/api/v1/conversations/${channel.id}/polls`;
    let releaseStale;
    let captured;
    const waitForRelease = new Promise((resolve) => { releaseStale = resolve; });
    const waitForCapture = new Promise((resolve) => { captured = resolve; });
    const holdStale = async (route) => {
      const response = await route.fetch();
      captured(response.status());
      await waitForRelease;
      await route.fulfill({ response });
    };
    await voter.route(pollList, holdStale, { times: 1 });
    const oldResponse = voter.waitForResponse((response) => response.url().endsWith('/polls') &&
      response.request().method() === 'GET', { timeout: 12000 });
    try {
      expect(await Promise.race([waitForCapture, oldResponse.then(() => null)])).toBe(200);
      await original.click();
      await expect(select.getByRole('button', { name: 'Friday 1 vote' })).toHaveAttribute('aria-pressed', 'true');
    } finally {
      releaseStale();
    }
    const completedOldResponse = await oldResponse;
    const oldData = (await completedOldResponse.json()).data;
    expect(oldData.polls[0].options.find((option) => option.text === 'Friday').votes).toBe(0);
    await expect(select.getByRole('button', { name: 'Friday 1 vote' })).toHaveAttribute('aria-pressed', 'true');
    await expect(select.getByRole('button', { name: 'Close voting' })).toHaveCount(0);

    await creator.bringToFront();
    await expect(create.getByRole('button', { name: 'Friday 1 vote' })).toBeVisible({ timeout: 12000 });
    await create.getByRole('button', { name: 'Close voting' }).click();
    await create.getByRole('button', { name: 'Confirm close' }).click();
    await expect(create.getByText('Poll closed', { exact: true })).toBeVisible();
    await voter.bringToFront();
    await expect(select.getByRole('button', { name: 'Friday 1 vote' })).toBeDisabled({ timeout: 12000 });
    expect(errors).toEqual([]);
  } finally { await Promise.all(contexts.map((ctx) => ctx.close())); }
});

test('an already loaded older poll closes without a reload', async ({ browser }) => {
  const contexts = await Promise.all([browser.newContext({ baseURL: web }), browser.newContext({ baseURL: web })]);
  try {
    const [owner, member] = contexts;
    const post = async (ctx, path, data, headers = {}, status = 201) => {
      const result = await ctx.request.post(api + path, { data, headers });
      expect(result.status()).toBe(status);
      return (await result.json()).data;
    };
    const login = async (ctx) => {
      const name = `oldpoll_${randomUUID().slice(0, 8)}`;
      const { accessToken } = await post(ctx, '/auth/signup', {
        username: name, email: `${name}@example.test`, password: 'PollFixtureOnly123!',
      });
      return { Authorization: `Bearer ${accessToken}` };
    };
    const [a, b] = await Promise.all(contexts.map(login));
    const { community } = await post(owner, '/communities', { name: 'Poll archive fixture', visibility: 'public' }, a);
    await post(member, `/communities/${community.id}/join`, {}, b, 200);
    const { channel } = await post(owner, `/communities/${community.id}/channels`, { name: 'Archive', announcementOnly: true }, a);
    await post(member, `/communities/${community.id}/channels/${channel.id}/join`, {}, b, 200);
    const path = `/conversations/${channel.id}/polls`;
    for (let i = 0; i < 21; i++) {
      await post(owner, path, { question: `Archive question ${i + 1}?`, options: ['Yes', 'No'] }, a);
    }
    const list = await owner.request.get(api + path, { headers: a });
    expect(list.ok()).toBe(true);
    const firstPage = (await list.json()).data;
    expect(firstPage.polls).toHaveLength(20);
    expect(firstPage.nextCursor).toBeTruthy();
    const tail = await owner.request.get(api + path, { headers: a, params: { cursor: firstPage.nextCursor } });
    expect(tail.ok()).toBe(true);
    const [older] = (await tail.json()).data.polls;

    const page = await member.newPage();
    await page.goto(`/channels/${channel.id}`);
    await page.bringToFront();
    await page.getByRole('button', { name: 'Channel polls', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Channel polls' });
    const olderHeading = dialog.getByRole('heading', { name: older.question, exact: true });
    await expect(olderHeading).toHaveCount(0);
    await dialog.getByRole('button', { name: 'More polls' }).click();
    await expect(olderHeading).toBeVisible();
    const card = dialog.getByRole('listitem').filter({ has: page.getByRole('heading', { name: older.question, exact: true }) });
    await expect(card.getByRole('button', { name: 'Yes 0 votes' })).toBeEnabled();
    await post(owner, `${path}/${older.id}/close`, {}, a, 200);
    await expect(card.getByText('Poll closed', { exact: true })).toBeVisible({ timeout: 12000 });
    await expect(card.getByRole('button', { name: 'Yes 0 votes' })).toBeDisabled();
    await expect(olderHeading).toHaveCount(1);
  } finally { await Promise.all(contexts.map((ctx) => ctx.close())); }
});
