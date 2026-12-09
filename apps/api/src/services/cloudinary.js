import { v2 as cloudinary } from 'cloudinary';
import { randomUUID } from 'node:crypto';
import { AppError } from '../utils/errors.js';
import { env } from '../config/env.js';

cloudinary.config({
  cloud_name: env.CLOUDINARY_CLOUD_NAME,
  api_key: env.CLOUDINARY_API_KEY,
  api_secret: env.CLOUDINARY_API_SECRET,
});

export const uploadStream = (buffer, resourceType = 'auto') => {
  return new Promise((resolve, reject) => {
    // Check if keys exist
    if (!env.CLOUDINARY_CLOUD_NAME && env.isTest) {
      // Mocked return for tests
      return resolve({
        secure_url: `https://res.cloudinary.com/demo/${resourceType}/upload/v1234/test_file`,
        public_id: `test_file_${randomUUID()}`,
        format: resourceType === 'video' ? 'mp4' : 'png',
        resource_type: resourceType,
        bytes: buffer.length,
        duration: resourceType === 'video' ? 5.5 : undefined,
      });
    }

    if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
      return reject(new AppError('File storage is not configured', 503, 'MEDIA_STORAGE_UNAVAILABLE'));
    }

    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: resourceType,
        folder: 'virexo_media',
        type: 'authenticated',
        overwrite: false,
        public_id: randomUUID(),
        timeout: 10000,
      },
      (error, result) => {
        if (error) {
          return reject(new AppError('File storage is temporarily unavailable', 502, 'MEDIA_UPLOAD_FAILED'));
        }
        resolve(result);
      }
    );
    stream.end(buffer);
  });
};

export const deleteResource = (publicId, resourceType = 'image') => {
  return new Promise((resolve, reject) => {
    if (!env.CLOUDINARY_CLOUD_NAME && env.isTest) {
      return resolve({ result: 'ok' });
    }

    cloudinary.uploader.destroy(
      publicId,
      { resource_type: resourceType },
      (error, result) => {
        if (error) {
          return reject(error);
        }
        resolve(result);
      }
    );
  });
};


export function makePrivateDownloadUrl(publicId, format, resourceType, download) {
  const expiresAt = Math.floor(Date.now() / 1000) + 120;
  if (!env.CLOUDINARY_CLOUD_NAME && env.isTest) {
    return { url: 'https://res.cloudinary.com/demo/image/authenticated/example', expiresAt };
  }
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError('File storage is not configured', 503, 'MEDIA_STORAGE_UNAVAILABLE');
  }
  const url = cloudinary.utils.private_download_url(publicId, format, {
    type: 'authenticated', resource_type: resourceType, expires_at: expiresAt, attachment: download, secure: true,
  });
  return { url, expiresAt };
}
