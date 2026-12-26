// App-shell service worker source generator for the production build.
// Kept in a standalone module so tests can execute the generated worker in a
// controlled ServiceWorkerGlobalScope-like context.

export const APP_SHELL_CACHE_PREFIX = 'studydesk-shell-';

/** Public shell assets copied verbatim by Vite (not present in the bundle). */
export const APP_SHELL_PUBLIC_FILES = [
  'manifest.webmanifest',
  'favicon.svg',
  'favicon.png',
  'icon-192.png',
  'icon-512.png',
  'apple-touch-icon.png',
];

/**
 * @param {string} buildId Cache-version hash for the build.
 * @param {string[]} files Bundle-relative files to precache alongside the shell.
 * @returns {string} Generated sw.js source.
 */
export function serviceWorkerSource(buildId, files) {
  return `const SCOPE_URL = self.registration.scope;
const CACHE_PREFIX = '${APP_SHELL_CACHE_PREFIX}' + encodeURIComponent(SCOPE_URL) + ':';
const CACHE_NAME = CACHE_PREFIX + '${buildId}';
const APP_SHELL_URL = new URL('./', SCOPE_URL).href;
const PRECACHE_URLS = [APP_SHELL_URL, ...${JSON.stringify(files)}.map((file) => new URL(file, SCOPE_URL).href)];
const STATIC_PATHS = new Set(PRECACHE_URLS.map((url) => new URL(url).pathname));
// Only this registration's immutable app chunks may fall back to an older generation.
async function olderCaches() {
 return (await caches.keys()).filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
}
async function cached(request, name=CACHE_NAME) {
 try {
  const cache=await caches.open(name);
  return await cache.match(request,{ignoreSearch:true,ignoreVary:true});
 } catch {return undefined}
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const existed=await caches.has(CACHE_NAME);
    const cache = await caches.open(CACHE_NAME);
    const results=await Promise.allSettled(PRECACHE_URLS.map(async (url) => {
      // Reload avoids installing a stale HTML shell from the HTTP cache that
      // could reference hashed assets missing from this build's precache.
      const response = await fetch(url, { cache: 'reload' });
      if (!response.ok || response.redirected) {
        throw new Error('Precache failed: ' + url + ' (' + response.status + ')');
      }
      await cache.put(url, response);
    }));
    const failed=results.find(result=>result.status==='rejected');
    if(failed){
      if(!existed)await caches.delete(CACHE_NAME).catch(()=>{});
      throw failed.reason;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Preserve one generation for tabs that still reference old lazy chunks.
    const previous=await olderCaches().catch(()=>[]);
    await Promise.allSettled(previous.slice(0,-1).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if(!request.url.startsWith(SCOPE_URL))return;
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const shell=await cached(APP_SHELL_URL);
      if (shell) return shell;
      try {
        return await fetch(request);
      } catch {
        return new Response(
          '<!doctype html><meta charset="utf-8"><title>Oroquill offline</title><main><h1>Oroquill is offline</h1><p>The app shell is not available on this device yet. Reconnect and reload once to make it available offline.</p></main>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }
  const path=new URL(request.url).pathname;
  if (STATIC_PATHS.has(path)) {
    event.respondWith(cached(request).then(response=>response || fetch(request)));
    return;
  }
  const relative=path.slice(new URL(SCOPE_URL).pathname.length);
  if(/^assets\\/[\\w.-]+-[\\w-]{8,}\\.(js|css)$/.test(relative)){
    event.respondWith((async()=>{
      const previous=await olderCaches().catch(()=>[]);
      const old=previous[previous.length-1];
      return (old&&await cached(request,old))||fetch(request);
    })());
  }
});
`;
}
