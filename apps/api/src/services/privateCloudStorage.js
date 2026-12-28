import { randomUUID } from 'node:crypto';
import { AppError } from '../utils/errors.js';

const NAMESPACE = 'virexo_private/';
const DOWNLOAD_HOST = 'api.cloudinary.com';
const MAX_BYTES = 10 * 1024 * 1024;
const DELIVER_FOR_SECONDS = 60;
const TIMEOUT_MS = 15000;
const resources = new Set(['image', 'video', 'raw']);

function unavailable() {
  return new AppError('Private storage is temporarily unavailable.', 503, 'PRIVATE_STORAGE_UNAVAILABLE');
}

export const allocatePrivateCloudKey = () => NAMESPACE + randomUUID();

function validKey(key) {
  return typeof key === 'string' && /^virexo_private\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(key);
}

function validFormat(format) {
  return typeof format === 'string' && /^[a-z0-9]{1,12}$/.test(format);
}

function validSize(bytes) {
  return Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_BYTES;
}

function validateObject(object) {
  if (!object || !validKey(object.key) || !resources.has(object.resourceType)
    || !validFormat(object.format) || !validSize(object.bytes)) throw unavailable();
}

async function readBoundedBytes(response, expected) {
  if (!response.ok || !response.body) {
    if (response.body) await response.body.cancel().catch(() => {});
    throw unavailable();
  }
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader != null && (!validSize(Number(lengthHeader)) || Number(lengthHeader) !== expected)) {
    await response.body.cancel().catch(() => {});
    throw unavailable();
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > expected) throw unavailable();
      chunks.push(Buffer.from(value));
    }
    if (size !== expected) throw unavailable();
    return Buffer.concat(chunks, size);
  } catch {
    await reader.cancel().catch(() => {});
    throw unavailable();
  } finally {
    reader.releaseLock();
  }
}

export function createPrivateCloudStorage({ client, cloudName, fetchImpl = fetch }) {
  if (!client || !/^[a-z0-9_-]{1,64}$/i.test(cloudName ?? '')) throw unavailable();

  async function put(buffer, resourceType, key = allocatePrivateCloudKey()) {
    if (!Buffer.isBuffer(buffer) || !validSize(buffer.length) || !resources.has(resourceType) || !validKey(key)) throw unavailable();
    try {
      const result = await new Promise((resolve, reject) => {
        const stream = client.uploader.upload_stream({
          type: 'authenticated',
          resource_type: resourceType,
          public_id: key,
          overwrite: false,
          timeout: TIMEOUT_MS,
        }, (error, value) => error ? reject(error) : resolve(value));
        stream.on('error', reject);
        stream.end(buffer);
      });
      if (result?.public_id !== key || result?.type !== 'authenticated' || result?.resource_type !== resourceType) throw unavailable();
      const object = { key, resourceType, format: result.format, bytes: result.bytes };
      validateObject(object);
      return object;
    } catch {
      throw unavailable();
    }
  }

  async function read(object, signal) {
    validateObject(object);
    try {
      const signed = new URL(client.utils.private_download_url(object.key, object.format, {
        type: 'authenticated',
        resource_type: object.resourceType,
        expires_at: Math.floor(Date.now() / 1000) + DELIVER_FOR_SECONDS,
      }));
      const correctPath = `/v1_1/${cloudName}/${object.resourceType}/download`;
      if (signed.protocol !== 'https:' || signed.hostname !== DOWNLOAD_HOST || signed.port
        || signed.username || signed.password || signed.pathname !== correctPath) throw unavailable();
      const deadline = AbortSignal.timeout(TIMEOUT_MS);
      const response = await fetchImpl(signed, { redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
      return await readBoundedBytes(response, object.bytes);
    } catch {
      throw unavailable();
    }
  }

  async function remove(object) {
    if (!object || !validKey(object.key) || !resources.has(object.resourceType)) throw unavailable();
    try {
      const result = await client.uploader.destroy(object.key, {
        type: 'authenticated', resource_type: object.resourceType, invalidate: true, timeout: TIMEOUT_MS,
      });
      if (!['ok', 'not found'].includes(result?.result)) throw unavailable();
    } catch {
      throw unavailable();
    }
  }

  return { put, read, remove };
}
