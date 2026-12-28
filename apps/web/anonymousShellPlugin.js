import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';

const PREFIX = 'virexo-anonymous-shell-';
const ASSET = /^assets\/[A-Za-z0-9._-]+\.(?:js|css|webp|png|svg|woff2)$/;
const MAX_BYTES = 2 * 1024 * 1024;

export function anonymousShellPlugin() {
  return {
    name: 'virexo-anonymous-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const index = bundle['index.html'];
      if (!index || index.type !== 'asset') throw new Error('The offline shell requires the static index output.');
      const assets = Object.values(bundle).filter((file) => ASSET.test(file.fileName));
      const size = assets.reduce((total, file) => total + Buffer.byteLength(file.type === 'chunk' ? file.code : file.source), 0);
      if (size > MAX_BYTES || !assets.some((file) => file.type === 'chunk')) throw new Error('The offline shell exceeded its static asset budget or has no entry script.');
      const paths = ['/index.html', ...assets.map(({ fileName }) => '/' + fileName).sort()];
      const hash = createHash('sha256').update(String(index.source)).update(paths.join('\n')).digest('hex').slice(0, 20);
      this.emitFile({
        type: 'asset', fileName: 'shell-worker.js',
        source: `
const cacheName = ${JSON.stringify(PREFIX + hash)};
const staticPaths = new Set(${JSON.stringify(paths)});
const allowedRoute = /^\\/(?:|landing|welcome|login|register|settings|conversations|verify-email|forgot-password|reset-password|admin|(?:dms|channels)\\/[A-Za-z0-9_-]+)\\/?$/;
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...staticPaths].map((path) => new Request(new URL(path, self.location.origin), {
      cache: 'reload', credentials: 'omit', redirect: 'error',
    })));
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(${JSON.stringify(PREFIX)}) && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate' && allowedRoute.test(url.pathname)) {
    event.respondWith(fetch(event.request).catch(async () => {
      const cache = await caches.open(cacheName);
      return await cache.match('/index.html') || Response.error();
    }));
  } else if (!url.search && staticPaths.has(url.pathname) && url.pathname !== '/index.html') {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(url.pathname) || fetch(event.request);
    })());
  }
});
`.trimStart(),
      });
    },
  };
}
