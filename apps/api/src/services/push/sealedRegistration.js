import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Buffer } from 'node:buffer';

const algorithm = 'aes-256-gcm';
const format = 1;
const ivLength = 12;
const tagLength = 16;

export function parseRegistryKey(raw) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(raw)) return null;
  const bytes = Buffer.from(raw, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === raw ? bytes : null;
}

export const digestRegistration = (identifier) => createHash('sha256').update(identifier).digest('hex');
const associated = (userId, familyId) => Buffer.from(JSON.stringify(['virexo-fcm-installation', userId, familyId]));

export function sealRegistration(identifier, userId, familyId, key) {
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv(algorithm, key, iv, { authTagLength: tagLength });
  cipher.setAAD(associated(userId, familyId));
  const ciphertext = Buffer.concat([cipher.update(identifier, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([format]), iv, cipher.getAuthTag(), ciphertext]);
}

export function openRegistration(bytes, userId, familyId, key) {
  const data = Buffer.from(bytes);
  const start = 1 + ivLength;
  const tagEnd = start + tagLength;
  if (data[0] !== format || data.length <= tagEnd) throw new Error('Invalid registration data.');
  const decipher = createDecipheriv(algorithm, key, data.subarray(1, start), { authTagLength: tagLength });
  decipher.setAAD(associated(userId, familyId));
  decipher.setAuthTag(data.subarray(start, tagEnd));
  return Buffer.concat([decipher.update(data.subarray(tagEnd)), decipher.final()]).toString('utf8');
}
