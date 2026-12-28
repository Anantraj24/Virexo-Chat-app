const LEASE_MS = 60_000;
const MAX_RETRY_MS = 60 * 60 * 1000;
const MAX_BATCH = 25;

function retryDelay(attempts) {
  return Math.min(MAX_RETRY_MS, 30_000 * 2 ** Math.min(attempts, 10));
}

export async function processPrivateCloudDeletions(prisma, { storage, apply = false, limit = 10, now = () => new Date() } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH) throw new RangeError('Invalid private cloud deletion batch size.');
  if (apply && typeof storage?.remove !== 'function') throw new TypeError('Private cloud removal requires a storage adapter.');

  const jobs = await prisma.privateCloudDeletion.findMany({
    where: { nextAttemptAt: { lte: now() } },
    orderBy: [{ nextAttemptAt: 'asc' }, { key: 'asc' }],
    take: limit,
  });
  const result = { ready: jobs.length, removed: 0, deferred: 0 };
  if (!apply) return result;

  for (const job of jobs) {
    const leaseTime = new Date(now().getTime() + LEASE_MS);
    const claim = await prisma.privateCloudDeletion.updateMany({
      where: { key: job.key, nextAttemptAt: job.nextAttemptAt, attempts: job.attempts },
      data: { nextAttemptAt: leaseTime },
    });
    if (claim.count !== 1) continue;

    const ownedJob = { key: job.key, nextAttemptAt: leaseTime, attempts: job.attempts };
    try {
      const inUse = await prisma.privateUpload.findUnique({
        where: { cloudKey: job.key },
        select: { id: true },
      });
      if (inUse) throw new Error('A draft still references this object.');
      await storage.remove({ key: job.key, resourceType: job.resourceType });
    } catch {
      const retryAt = new Date(now().getTime() + retryDelay(job.attempts));
      const retry = await prisma.privateCloudDeletion.updateMany({
        where: ownedJob,
        data: { nextAttemptAt: retryAt, attempts: Math.min(1000, job.attempts + 1) },
      });
      result.deferred += retry.count;
      continue;
    }
    const deleted = await prisma.privateCloudDeletion.deleteMany({ where: ownedJob });
    result.removed += deleted.count;
  }
  return result;
}
