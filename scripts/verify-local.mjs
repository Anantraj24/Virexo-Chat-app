import { spawnSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';
import { assertDisposableDatabase } from '../apps/api/src/__tests__/disposableDatabase.js';

const env = { ...process.env, NODE_ENV: 'test', EMAIL_PROVIDER: 'console' };
assertDisposableDatabase({ nodeEnv: env.NODE_ENV, databaseUrl: env.DATABASE_URL });
const npmEntry = process.env.npm_execpath;
if (!npmEntry) throw new Error('Run this verifier using npm run verify:local.');

for (const args of [
  ['run', 'build', '-w', 'apps/api'],
  ['exec', '-w', 'apps/api', '--', 'prisma', 'migrate', 'deploy'],
  ['run', 'lint'],
  ['run', 'test:api'],
  ['run', 'test:web'],
  ['run', 'build', '-w', 'apps/web'],
  ['run', 'test:workspace'],
  ['run', 'test:e2e'],
]) {
  console.log(`> npm ${args.join(' ')}`);
  const result = spawnSync(process.execPath, [npmEntry, ...args], { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
