import { Buffer } from 'node:buffer';
import { ECDH } from 'node:crypto';
import { URL } from 'node:url';

const supportedOrigin = 'https://fcm.googleapis.com';
const supportedPath = /^\/fcm\/send\/[A-Za-z0-9_:.-]{16,512}$/;

function exactBase64Url(raw, size) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  const value = Buffer.from(raw, 'base64url');
  return value.length === size && value.toString('base64url') === raw ? value : null;
}

export function validPushPublicKey(raw) {
  const bytes = exactBase64Url(raw, 65);
  if (bytes?.[0] !== 4) return false;
  try { return Boolean(ECDH.convertKey(bytes, 'prime256v1')); }
  catch { return false; }
}

export function parseWebSubscription(value, now = Date.now()) {
  if (!value || typeof value.endpoint !== 'string' || value.endpoint.length > 768) return null;
  let url;
  try { url = new URL(value.endpoint); } catch { return null; }
  if (url.origin !== supportedOrigin || !supportedPath.test(url.pathname) || value.endpoint !== url.origin + url.pathname) return null;

  const auth = exactBase64Url(value.keys?.auth, 16);
  if (!validPushPublicKey(value.keys?.p256dh) || !auth) return null;
  const expirationTime = value.expirationTime ?? null;
  if (expirationTime !== null && (!Number.isSafeInteger(expirationTime) || expirationTime <= now || expirationTime > 8.64e15)) return null;
  return { endpoint: url.href, expirationTime, keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } };
}
