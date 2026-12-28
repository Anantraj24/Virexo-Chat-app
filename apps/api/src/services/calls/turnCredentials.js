import { createHmac, randomUUID } from 'node:crypto';
import { AppError } from '../../utils/errors.js';

const lifetimeSeconds = 600;
const turnUrl = /^(turns?):([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/i;

export function getCallIceConfig({ urls, secret, allowInsecureLoopback = false, now = Date.now }) {
  const list = urls.split(',').map((url) => url.trim()).filter(Boolean);
  if (!list.length && !secret) return { iceServers: [], iceTransportPolicy: 'all' };

  const safe = list.length > 0 && list.length <= 4 && list.every((url) => {
    const match = url.match(turnUrl);
    if (!match) return false;
    const [, scheme, host, port, transport] = match;
    if (port !== undefined && (+port < 1 || +port > 65_535)) return false;
    if (scheme === 'turns') return transport !== 'udp';
    return allowInsecureLoopback && host === '127.0.0.1';
  });
  if (!safe || secret.length < 32 || secret.trim() !== secret) {
    throw new AppError('Call relay is not configured.', 503, 'CALL_RELAY_UNAVAILABLE');
  }

  const expiresAt = Math.floor(now() / 1000) + lifetimeSeconds;
  const username = `${expiresAt}:${randomUUID()}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { iceTransportPolicy: 'relay', iceServers: [{ urls: list, username, credential }] };
}
