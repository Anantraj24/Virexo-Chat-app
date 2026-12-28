import process from 'node:process';
import { URL } from 'node:url';
import { env } from '../src/config/env.js';
import prisma from '../src/config/prisma.js';
import { getPrivateCloudProvider } from '../src/services/privateMediaProvider.js';
import { runPrivateCloudMaintenance } from '../src/services/privateCloudMaintenance.js';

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

const options = process.argv.slice(2);
try {
  if (!(env.isTest || env.isDevelopment) || !isLocalDisposableDatabase(env.DATABASE_URL)) {
    throw new Error('Private cloud maintenance requires a disposable loopback database and nonproduction mode.');
  }
  if (options.length > 1 || options.some((value) => value !== '--apply')) {
    throw new Error('Run without options for a dry run, or pass --apply for one authorized nonproduction batch.');
  }
  const apply = options[0] === '--apply';
  const storage = apply ? getPrivateCloudProvider() : null;
  if (apply && !storage) throw new Error('Private cloud storage must be explicitly configured before applying maintenance.');
  const results = await runPrivateCloudMaintenance(prisma, { apply, storage });
  process.stdout.write(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...results }) + '\n');
} catch (error) {
  if (error?.message?.startsWith('Private cloud maintenance requires') || error?.message?.startsWith('Private cloud storage must')
    || error?.message?.startsWith('Run without options')) process.stderr.write(error.message + '\n');
  else process.stderr.write('Private cloud maintenance did not finish. Verify the disposable database, configuration and credentials.\n');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
