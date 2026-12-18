// App-shell service worker source generator for the production build.
// Kept in a standalone module so tests can execute the generated worker in a
// controlled ServiceWorkerGlobalScope-like context.

export const APP_SHELL_CACHE_PREFIX = 'studydesk-shell-';

/** Public shell assets copied verbatim by Vite (not present in the bundle). */
export const APP_SHELL_PUBLIC_FILES = [
  'manifest.webmanifest',
  'favicon.svg',
  'icon-512.png',
  'apple-touch-icon.png',
];

/**
 * @param {string} buildId Cache-version hash for the build.
 * @param {string[]} files Bundle-relative files to precache alongside the shell.
 * @returns {string} Generated sw.js source.
 */
export function serviceWorkerSource(buildId, files) {
  return `const CACHE_PREFIX = '${APP_SHELL_CACHE_PREFIX}';
const CACHE_NAME = CACHE_PREFIX + '${buildId}';
const SCOPE_URL = self.registration.scope;
const APP_SHELL_URL = new URL('./', SCOPE_URL).href;
const PRECACHE_URLS = [APP_SHELL_URL, ...${JSON.stringify(files)}.map((file) => new URL(file, SCOPE_URL).href)];
const STATIC_PATHS = new Set(PRECACHE_URLS.map((url) => new URL(url).pathname));
const SHELL_URL = APP_SHELL_URL;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(PRECACHE_URLS.map(async (url) => {
      // Reload avoids installing a stale HTML shell from the HTTP cache that
      // could reference hashed assets missing from this build's precache.
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok) {
        throw new Error('Precache failed: ' + url + ' (' + response.status + ')');
      }
      await cache.put(url, response);
    }));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const shell = await cache.match(SHELL_URL, { ignoreSearch: true, ignoreVary: true });
      if (shell) return shell;
      try {
        return await fetch(request);
      } catch {
        return new Response(
          '<!doctype html><meta charset="utf-8"><title>StudyDesk offline</title><main><h1>StudyDesk is offline</h1><p>The app shell is not available on this device yet. Reconnect and reload once to make it available offline.</p></main>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }
  if (!STATIC_PATHS.has(new URL(request.url).pathname)) return;
  event.respondWith(caches.open(CACHE_NAME).then(async (cache) => {
    const cached = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
    return cached || fetch(request);
  }));
});
`;
}
