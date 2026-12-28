import { expect, test } from '@playwright/test';

test('text queue survives reload and stays isolated by account and conversation', async ({ page }) => {
  await page.goto('/@vite/client');
  const initial = await page.evaluate(async () => {
    const storage = await import('/src/lib/messageOutbox.js');
    await storage.queueTextMessage('account-a', { conversationId: 'room-1', idempotencyKey: 'same-key', content: 'Account A', replyTo: 'parent' });
    await storage.queueTextMessage('account-b', { conversationId: 'room-1', idempotencyKey: 'same-key', content: 'Account B' });
    await storage.queueTextMessage('account-a', { conversationId: 'room-2', idempotencyKey: 'second-key', content: 'Another room' });
    const one = await storage.listQueuedTexts('account-a', 'room-1');
    const wrong = await storage.listQueuedTexts('account-a', 'not-my-room');
    return { one, wrong };
  });
  expect(initial.one).toMatchObject([{ accountId: 'account-a', content: 'Account A', replyTo: 'parent', idempotencyKey: 'same-key' }]);
  expect(initial.wrong).toEqual([]);

  await page.reload();
  const results = await page.evaluate(async () => {
    const storage = await import('/src/lib/messageOutbox.js');
    const afterReload = await storage.listQueuedTexts('account-a');
    await storage.removeQueuedText('account-a', 'same-key');
    const remainingA = await storage.listQueuedTexts('account-a');
    await storage.clearAccountOutbox('account-a');
    const cleared = await storage.listQueuedTexts('account-a');
    const remainingB = await storage.listQueuedTexts('account-b');
    let attachmentRejected = false;
    try {
      await storage.queueTextMessage('account-b', {
        conversationId: 'room-1', idempotencyKey: 'invalid', content: 'With an attachment', attachments: [{ name: 'example.pdf' }],
      });
    } catch {
      attachmentRejected = true;
    }
    return { afterReload, remainingA, cleared, remainingB, attachmentRejected };
  });
  expect(results.afterReload.map(({ idempotencyKey }) => idempotencyKey)).toEqual(['same-key', 'second-key']);
  expect(results.remainingA.map(({ content }) => content)).toEqual(['Another room']);
  expect(results.cleared).toEqual([]);
  expect(results.remainingB).toMatchObject([{ idempotencyKey: 'same-key', content: 'Account B' }]);
  expect(results.attachmentRejected).toBe(true);
});
