import { cloudinaryClient } from './cloudinary.js';
import { env } from '../config/env.js';
import { createPrivateCloudStorage } from './privateCloudStorage.js';

export const cloudPrivateMediaEnabled = () => env.PRIVATE_MEDIA_CLOUD_ENABLED === true
  && Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

export function getPrivateCloudProvider() {
  return cloudPrivateMediaEnabled()
    ? createPrivateCloudStorage({ client: cloudinaryClient, cloudName: env.CLOUDINARY_CLOUD_NAME })
    : null;
}
