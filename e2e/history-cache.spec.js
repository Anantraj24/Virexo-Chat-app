import { expect, test } from '@playwright/test';

test('private history storage is bounded, encrypted, account-scoped and rejects a stale write after revocation', async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: { code: 'TEST_NO_SESSION' } } }));
  await page.goto('/login');
  const results = await page.evaluate(async () => {
    const { savePrivateTextHistory, readPrivateTextHistory, clearAccountPrivateHistory, revokePrivateTextHistory } =
      await import('/src/lib/privateHistoryCache.js');
    const sameAccount = () => true;
    const now = Date.now() - 200;
    const sample = (roomId, i, changes = {}) => ({
      id: `fixture-${i}`, conversationId: roomId, senderId: 'sender', createdAt: new Date(now).toISOString(),
      content: `test-only-${i}`, sender: { username: 'synthetic', displayName: 'Test friend' },
      attachments: [{ url: '/api/private/test-only' }], ...changes,
    });
    const Scope = { accountId: 'tester-a', roomId: 'room-a', stillAuthorized: sameAccount };
    const otherScope = { accountId: 'tester-b', roomId: 'room-a', stillAuthorized: sameAccount };
    const rows = Array.from({ length: 32 }, (_, i) => sample('room-a', i, { isDeleted: i === 31 }));
    await savePrivateTextHistory({ ...Scope, rows, observedAt: now });
    await savePrivateTextHistory({ ...otherScope, rows: [sample('room-a', 901)], observedAt: now });
    const visible = await readPrivateTextHistory(Scope);
    const other = await readPrivateTextHistory(otherScope);
    const locked = await readPrivateTextHistory({ ...Scope, stillAuthorized: () => false });
    const expired = await readPrivateTextHistory({ ...Scope, now: now + 12 * 60 * 60 * 1000 });
    const raw = await new Promise((resolve, reject) => {
      const request = indexedDB.open('virexo-text-history');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction('history', 'readonly');
        const query = tx.objectStore('history').get(['tester-a', 'room-a']);
        query.onsuccess = () => resolve({ keys: Object.keys(query.result), encryptedBytes: query.result.ciphertext.byteLength });
        tx.oncomplete = () => database.close();
      };
    });

    await revokePrivateTextHistory({ ...Scope, observedAt: now + 20 });
    const wroteStale = await savePrivateTextHistory({ ...Scope, rows, observedAt: now + 10 });
    const revoked = await readPrivateTextHistory(Scope);
    for (let i = 0; i < 11; i += 1) {
      const roomId = `room-${i}`;
      await savePrivateTextHistory({ ...Scope, roomId, rows: [sample(roomId, i)], observedAt: now + 30 + i });
    }
    const evicted = await readPrivateTextHistory({ ...Scope, roomId: 'room-0' });
    const newest = await readPrivateTextHistory({ ...Scope, roomId: 'room-10' });
    await clearAccountPrivateHistory(Scope.accountId);
    const cleared = await readPrivateTextHistory({ ...Scope, roomId: 'room-10' });
    const otherRemaining = await readPrivateTextHistory(otherScope);
    return { visible, other, locked, expired, raw, wroteStale, revoked, evicted, newest, cleared, otherRemaining };
  });
  expect(results.visible).toHaveLength(30);
  expect(results.visible[0].id).toBe('fixture-2');
  expect(results.visible.at(-1)).toMatchObject({ isDeleted: true, content: '', attachments: [] });
  expect(results.visible.every((message) => message.attachments.length === 0)).toBe(true);
  expect(results.other.map(({ id }) => id)).toEqual(['fixture-901']);
  expect(results.raw.keys).not.toContain('messages');
  expect(results.raw.encryptedBytes).toBeGreaterThan(0);
  expect(results.locked).toBeNull();
  expect(results.expired).toBeNull();
  expect(results.wroteStale).toBe(false);
  expect(results.revoked).toBeNull();
  expect(results.evicted).toBeNull();
  expect(results.newest.map(({ id }) => id)).toEqual(['fixture-10']);
  expect(results.cleared).toBeNull();
  expect(results.otherRemaining.map(({ id }) => id)).toEqual(['fixture-901']);
});
