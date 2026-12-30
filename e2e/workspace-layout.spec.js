import { expect, test } from '@playwright/test';

const self = { id: 'test-self', username: 'maya', displayName: 'Maya', isEmailVerified: true };
const contact = { id: 'test-contact', username: 'neel', displayName: 'Neel Singh', bio: 'Weekend cycling' };
const conversation = { id: 'test-thread', type: 'direct', members: [{ user: self }, { user: contact }] };

test.beforeEach(async ({ page }) => {
  // Fixtures are only used to exercise the rendering contract. Server behavior has separate tests.
  await page.route('**/api/v1/**', async (route) => {
    const incoming = route.request();
    const path = new URL(incoming.url()).pathname;
    const headers = {
      'access-control-allow-origin': new URL(page.url()).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type, x-request-id',
    };
    if (incoming.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path.endsWith('/auth/me') && incoming.headers().authorization !== 'Bearer ui-fixture') {
      return route.fulfill({ status: 401, headers, json: { success: false } });
    }
    const data = path.endsWith('/auth/refresh') ? { accessToken: 'ui-fixture' }
      : path.endsWith('/auth/me') ? { user: self }
      : path.endsWith('/conversations') ? { conversations: [conversation] }
      : path.endsWith('/conversations/test-thread') ? { conversation }
      : path.endsWith('/conversations/test-thread/notification-preference') ? { muted: false }
      : path.endsWith('/users/test-contact/block') ? { blocked: false }
      : path.endsWith('/messages/conversation/test-thread') ? {
        messages: [{
          id: 'test-long', senderId: contact.id, sender: contact,
          content: 'नमस्ते Maya 👋 https://example.test/' + 'long-segment'.repeat(20),
          createdAt: '2026-10-03T10:00:00.000Z', attachments: [],
        }], pagination: { hasNextPage: false },
      }
      : path.endsWith('/notifications') ? { notifications: [], unreadCount: 0, pagination: { hasNextPage: false, nextCursor: null, nextCursorId: null } }
      : path.endsWith('/notifications/unread-count') ? { unreadCount: 0 } : {};
    await route.fulfill({ headers, json: { success: true, data } });
  });
  await page.route('**/socket.io/**', (route) => route.abort());
});

for (const [width, height] of [[360, 800], [390, 844], [412, 915], [768, 1024], [1366, 768], [1440, 900], [1920, 1080]]) {
  for (const theme of ['light', 'dark']) {
    test(`inbox, thread, details and Back at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((value) => localStorage.setItem('virexo-theme', value), theme);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/');
      const inbox = page.getByRole('navigation', { name: 'Conversations' });
      await expect(inbox.getByRole('link', { name: /Neel Singh/ })).toBeVisible();
      await expect(page.getByText(/Matthew Anderson/)).toHaveCount(0);
      if (process.env.VIREXO_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.VIREXO_SCREENSHOTS}/inbox-${width}-${theme}.png` });
      }
      const notificationsLoaded = page.waitForResponse(response =>
        response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/api/v1/notifications'));
      await page.getByRole('button', { name: 'Notifications' }).click();
      expect((await notificationsLoaded).status()).toBe(200);
      await expect(page.getByText('No notifications')).toBeVisible();
      await expect(page.getByText('Could not load notifications.')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('region', { name: 'Recent notifications' })).toHaveCount(0);
      await inbox.getByRole('link', { name: /Neel Singh/ }).click();
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
      if (width < 768) await expect(inbox).not.toBeVisible();
      await expect(page.locator('.vx-bubble').getByText(/नमस्ते Maya/)).toBeVisible();
      expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.VIREXO_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.VIREXO_SCREENSHOTS}/thread-${width}-${theme}.png` });
      }
      await page.getByRole('button', { name: 'Conversation details' }).click();
      await expect(page.getByRole('dialog')).toContainText('Weekend cycling');
      await expect(page.getByRole('dialog')).toContainText('No shared files');
      await expect(page.getByRole('switch', { name: 'Mute message notifications' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Block direct contact' })).toBeVisible();
      expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.VIREXO_SCREENSHOTS) {
        await page.screenshot({ path: `${process.env.VIREXO_SCREENSHOTS}/details-${width}-${theme}.png` });
      }
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await page.locator('html').evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
      await page.goBack();
      await expect(inbox.getByRole('link', { name: /Neel Singh/ })).toBeVisible();
      expect(errors).toEqual([]);
    });
  }
}

test('search opens after deferred loading and remains available by keyboard', async ({ page }) => {
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Search Virexo' });
  const query = page.getByPlaceholder('Search messages, users, or conversations...');
  await expect(trigger).toBeVisible();
  await expect(query).toHaveCount(0);
  await trigger.click();
  await expect(query).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(query).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(query).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(query).toHaveCount(0);
});
