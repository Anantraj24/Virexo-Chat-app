import { isIP } from 'node:net';
import { URL } from 'node:url';

export function httpsOrigin(value, name) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be a public HTTPS origin.`); }
  const hostname = url.hostname;
  if (url.protocol !== 'https:' || isIP(hostname) || hostname.startsWith('[')
      || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(hostname)
      || /\.(?:localhost|local|internal|test|invalid|example)$/i.test(hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be a public HTTPS origin without a path or credentials.`);
  }
  return url.origin;
}

export async function verifyHostingTarget({
  apiUrl, webUrl, fetcher = globalThis.fetch, timeout = (ms) => globalThis.AbortSignal.timeout(ms),
}) {
  const target = httpsOrigin(apiUrl, 'VITE_API_URL');
  const origin = httpsOrigin(webUrl, 'VIREXO_WEB_ORIGIN');
  for (const [path, status] of [['/health', 'healthy'], ['/ready', 'ready']]) {
    let response;
    try {
      response = await fetcher(target + path, {
        headers: { Accept: 'application/json', Origin: origin },
        redirect: 'error', signal: timeout(8_000),
      });
    } catch { throw new Error(`Could not reach the Virexo API at ${target + path}.`); }
    if (!response.ok) throw new Error(`Virexo API ${path} returned HTTP ${response.status}.`);
    if (response.headers.get('access-control-allow-origin') !== origin
        || response.headers.get('access-control-allow-credentials') !== 'true') {
      throw new Error(`Virexo API ${path} does not allow credentialed requests from ${origin}.`);
    }
    let body;
    try { body = await response.json(); } catch { throw new Error(`Virexo API ${path} did not return JSON.`); }
    if (body?.success !== true || body.data?.status !== status || body.data?.service !== 'Virexo API'
        || (path === '/ready' && body.data.database !== 'connected')) {
      throw new Error(`Virexo API ${path} did not confirm ${status} status.`);
    }
  }
  return { apiOrigin: target, webOrigin: origin };
}
