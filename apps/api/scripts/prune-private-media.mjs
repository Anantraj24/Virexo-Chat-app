import process from 'node:process';
import { URL } from 'node:url';
import { env } from '../src/config/env.js';
import prisma from '../src/config/prisma.js';
import { localPrivateMediaEnabled } from '../src/services/privateAttachmentService.js';
import { pruneLocalPrivateUploads } from '../src/services/privateMediaCleanup.js';

function isLocalDisposableDatabase(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && ['/virexo_test', '/virexo_dev'].includes(url.pathname)
      && !url.search && !url.hash;
  } catch {
    return false;
  }
}

const args = process.argv.slice(2);
try {
  if (!localPrivateMediaEnabled() || !isLocalDisposableDatabase(env.DATABASE_URL)) {
    throw new Error('Cleanup is available only in enabled local private-media mode on virexo_test or virexo_dev (loopback only).');
  }
  if (args.length > 1 || args.some((arg) => arg !== '--apply')) {
    throw new Error('Run without arguments for a dry run or pass --apply to remove up to 100 eligible records.');
  }
  const apply = args[0] === '--apply';
  const report = await pruneLocalPrivateUploads(prisma, { apply });
  process.stdout.write(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...report }) + '\n');
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
