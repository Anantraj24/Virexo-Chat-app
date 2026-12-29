import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, access } from 'node:fs/promises';
import { installSyntheticEmailMailbox } from './syntheticEmailMailbox.mjs';

const address = 'native_owner_1234abcd@example.test';
const local = { nodeEnv: 'test', databaseUrl: 'postgresql://127.0.0.1:1/virexo_test', addresses: [address] };

test('rejects non-test environment, non-disposable DB and non-fixture recipient configuration', () => {
  assert.throws(() => installSyntheticEmailMailbox({ ...local, nodeEnv: 'production' }));
  assert.throws(() => installSyntheticEmailMailbox({ ...local, databaseUrl: 'postgresql://example.test/virexo_test' }));
  assert.throws(() => installSyntheticEmailMailbox({ ...local, databaseUrl: 'postgresql://127.0.0.1:1/main' }));
  assert.throws(() => installSyntheticEmailMailbox({ ...local, addresses: ['someone@example.test'] }));
});

test('captures only synthetic addresses and restores fetch and removes the captured code on cleanup', async () => {
  const original = globalThis.fetch;
  const mailbox = installSyntheticEmailMailbox(local);
  const path = mailbox.pathFor(address);
  const send = to => globalThis.fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    body: JSON.stringify({ to: [{ email: to }], subject: 'Your Virexo sign-in code', textContent: 'Your sign-in code is 123456.' }),
  });
  try {
    assert.throws(() => mailbox.pathFor('unrelated@example.test'));
    await assert.rejects(globalThis.fetch('https://example.test/'));
    await assert.rejects(send('unrelated@example.test'));
    await assert.rejects(access(path));
    assert.equal((await send(address)).status, 201);
    assert.equal(await readFile(path, 'utf8'), '123456');
  } finally {
    mailbox.close();
  }
  assert.equal(globalThis.fetch, original);
  await assert.rejects(access(path));
});
