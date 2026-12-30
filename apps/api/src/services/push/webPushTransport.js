import { parseWebSubscription, validPushPublicKey } from './webSubscription.js';
import * as webPush from 'web-push';

const genericWake = JSON.stringify({ kind: 'sync_messages' });
const privateKeyShape = /^[A-Za-z0-9_-]{43}$/;

export function createWebPushTransport({ subject, publicKey, privateKey }, sender = webPush) {
  if (typeof subject !== 'string' || !/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(subject) ||
      !validPushPublicKey(publicKey) || !privateKeyShape.test(privateKey ?? '')) {
    throw new Error('Web Push configuration is incomplete.');
  }
  async function send(value, callTtl) {
    const parsed = parseWebSubscription(value);
    if (!parsed) return { status: 'invalid_registration' };
    const options = { vapidDetails: { subject, publicKey, privateKey }, TTL: callTtl || 60, timeout: 5000, urgency: callTtl ? 'high' : 'normal' };
    let code;
    try { code = (await sender.sendNotification(parsed, callTtl ? JSON.stringify({ kind: 'sync_calls' }) : genericWake, options)).statusCode; }
    catch (error) { code = error?.statusCode; }
    if (code >= 200 && code < 300) return { status: 'accepted' };
    if (code === 404 || code === 410) return { status: 'unregistered' };
    if (code === 401 || code === 403) return { status: 'credentials_unavailable' };
    if (code == null || code === 429 || code >= 500) return { status: 'retryable' };
    return { status: 'rejected' };
  }
  return { sendWake: value => send(value), sendCallWake: (value, ttl) => Number.isInteger(ttl) && ttl >= 1 && ttl <= 30 ? send(value, ttl) : { status: 'rejected' } };
}
