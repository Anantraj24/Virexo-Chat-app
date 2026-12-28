import { processPrivateCloudDeletions } from './privateCloudJobs.js';
import { pruneCloudPrivateUploads } from './privateMediaCleanup.js';

export async function runPrivateCloudMaintenance(prisma, { apply = false, storage, now = () => new Date() } = {}) {
  if (apply && typeof storage?.remove !== 'function') {
    throw new TypeError('A private cloud adapter must be configured before applying maintenance.');
  }
  const expiration = await pruneCloudPrivateUploads(prisma, { apply, now: now() });
  const deletion = await processPrivateCloudDeletions(prisma, { apply, storage, now });
  return { expiration, deletion };
}
