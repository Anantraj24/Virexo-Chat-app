import prisma from '../config/prisma.js';
import { allocatePrivateCloudKey } from './privateCloudStorage.js';
import { AppError } from '../utils/errors.js';

const unavailable = () => new AppError('Private storage is temporarily unavailable.', 503, 'PRIVATE_STORAGE_UNAVAILABLE');

export const storageFields = {
  data: true, cloudKey: true, cloudFormat: true, cloudResourceType: true, size: true,
};

export function reservePrivateStorage(cloud, resourceType, buffer) {
  return cloud ? { cloudKey: allocatePrivateCloudKey(), cloudResourceType: resourceType } : { data: buffer };
}

export async function publishPrivateStorage(draft, row, cloud, buffer) {
  if (!row.cloudKey) return;
  const unclaimed = { id: draft.id, cloudKey: row.cloudKey, claimedAt: null, cloudFormat: null };
  try {
    const object = await cloud.put(buffer, row.cloudResourceType, row.cloudKey);
    if (object.key !== row.cloudKey || object.resourceType !== row.cloudResourceType || object.bytes !== buffer.length
        || typeof object.format !== 'string' || !/^[a-z0-9]{1,12}$/.test(object.format)) throw unavailable();
    const updated = await prisma.privateUpload.updateMany({
      where: {
        ...unclaimed, expiresAt: { gt: new Date() },
        conversation: { members: { some: { userId: row.ownerId } } },
      },
      data: { cloudFormat: object.format },
    });
    if (updated.count !== 1) throw unavailable();
  } catch {
    // The deletion trigger preserves the key even if the upload outcome was unknown.
    // If PostgreSQL is unavailable, regular expiry can retire this reservation later.
    await prisma.privateUpload.deleteMany({ where: unclaimed }).catch(() => {});
    throw unavailable();
  }
}

export async function readPrivateStorage(file, cloud) {
  if (file.data) return Buffer.from(file.data);
  if (!cloud || !file.cloudFormat) throw unavailable();
  return cloud.read({
    key: file.cloudKey, resourceType: file.cloudResourceType, format: file.cloudFormat, bytes: file.size,
  });
}
