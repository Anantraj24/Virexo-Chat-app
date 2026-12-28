import { spawnSync } from 'node:child_process';
import process from 'node:process';
import console from 'node:console';
import { localVerificationEnv } from './verification-env.mjs';

const env = localVerificationEnv(process.env);
const npmEntry = process.env.npm_execpath;
if (!npmEntry) throw new Error('Run this verifier using npm run verify:local.');

const guard = spawnSync(process.execPath, ['--test', 'scripts/verification-env.test.mjs', 'scripts/hosting-preflight.test.mjs'], { env, stdio: 'inherit' });
if (guard.error) throw guard.error;
if (guard.status !== 0) process.exit(guard.status ?? 1);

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
