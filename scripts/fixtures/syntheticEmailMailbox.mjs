import { URL } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDisposableDatabase } from '../../apps/api/src/__tests__/disposableDatabase.js';

// Only for the local JVM verification harness. No HTTP route or authentication bypass is installed.
export function installSyntheticEmailMailbox({ nodeEnv, databaseUrl, addresses }) {
  assertDisposableDatabase({ nodeEnv, databaseUrl });
  if (!addresses.length || addresses.some(address => !/^native_[a-z]+_[a-f0-9]{8}@example\.test$/.test(address))) {
    throw new Error('Synthetic mailbox accepts only generated fixture addresses.');
  }
  const directory = mkdtempSync(join(tmpdir(), 'virexo-otp-mailbox-'));
  const paths = new Map(addresses.map((email, index) => [email, join(directory, `code-${index}.txt`)]));
  const resetPaths = new Map(addresses.map((email, index) => [email, join(directory, `reset-${index}.txt`)]));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (url.href === 'https://api.brevo.com/v3/smtp/email') {
      if (options?.method !== 'POST') throw new Error('Unexpected synthetic provider method.');
      const payload = JSON.parse(options.body);
      const recipient = payload.to?.length === 1 ? payload.to[0]?.email : null;
      if (!paths.has(recipient)) throw new Error('Synthetic mailbox denied recipient.');
      if (payload.subject === 'Your Virexo sign-in code') {
        const match = /^Your sign-in code is ([0-9]{6})\./.exec(payload.textContent);
        if (!match) throw new Error('Synthetic mailbox denied malformed OTP message.');
        const path = paths.get(recipient);
        await writeFile(path + '.tmp', match[1], { mode: 0o600 });
        await rename(path + '.tmp', path);
      } else if (payload.subject === 'Reset your Virexo password') {
        const line = payload.textContent.split('\n').find(value => value.startsWith('http://localhost:5173/reset-password?token='));
        const link = line ? new URL(line) : null;
        const token = link?.searchParams.get('token');
        if (!link || link.origin !== 'http://localhost:5173' || link.pathname !== '/reset-password' ||
          !/^[a-f0-9]{64}$/.test(token ?? '') || link.search !== `?token=${token}` || link.hash) {
          throw new Error('Synthetic mailbox denied malformed reset message.');
        }
        const path = resetPaths.get(recipient);
        await writeFile(path + '.tmp', token, { mode: 0o600 });
        await rename(path + '.tmp', path);
      } else if (payload.subject !== 'Verify your Virexo account') {
        throw new Error('Synthetic mailbox denied unexpected message.');
      }
      return new globalThis.Response('{"messageId":"synthetic-only"}', { status: 201 });
    }
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
      throw new Error('Synthetic verification denied external fetch.');
    }
    return originalFetch(input, options);
  };
  return {
    pathFor(email) {
      if (!paths.has(email)) throw new Error('Synthetic mailbox denied recipient.');
      return paths.get(email);
    },
    resetPathFor(email) {
      if (!resetPaths.has(email)) throw new Error('Synthetic mailbox denied recipient.');
      return resetPaths.get(email);
    },
    close() {
      globalThis.fetch = originalFetch;
      rmSync(directory, { recursive: true, force: true });
    },
  };
}
