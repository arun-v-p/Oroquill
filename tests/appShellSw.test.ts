import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { serviceWorkerSource } from '../scripts/app-shell-sw.mjs';

const ORIGIN = 'https://arun-v-p.github.io';
const SCOPE = `${ORIGIN}/StudyDesk/`;
const ASSETS = ['assets/index-abc123.js', 'assets/index-def456.css', 'manifest.webmanifest'];
const prefix = 'studydesk-shell-' + encodeURIComponent(SCOPE) + ':';
const BUILD_ID = 'build00000000001';

interface FakeResponse {
  ok: boolean;
  status: number;
  body: string;
}

interface FakeRequest {
  method: string;
  url: string;
  mode?: string;
}

interface FetchCall {
  url: string;
  init?: { cache?: string };
}

interface EventLike {
  request?: FakeRequest;
  data?: unknown;
  waitUntil?: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<unknown>) => void;
}

class OfflineResponse {
  ok: boolean;
  status: number;
  body: string;

  constructor(body = '', init: { status?: number } = {}) {
    this.body = body;
    this.status = init.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
  }
}

function createWorkerHarness(
  options: {
    cacheFailure?: 'open' | 'match' | 'put' | 'delete';
    fetchFailure?: boolean;
    failingUrl?: string;
    existingCaches?: string[];
  } = {},
) {
  const listeners = new Map<string, (event: EventLike) => void>();
  const cacheStore = new Map<string, Map<string, FakeResponse>>();
  for (const name of options.existingCaches ?? []) cacheStore.set(name, new Map());
  const fetchCalls: FetchCall[] = [];
  let skipWaitingCalls = 0;
  let claimCalls = 0;

  const fetchImpl = vi.fn(async (input: string | FakeRequest, init?: { cache?: string }) => {
    const url = typeof input === 'string' ? input : input.url;
    fetchCalls.push({ url, init });
    if (options.fetchFailure) throw new Error('offline');
    if (options.failingUrl && url === options.failingUrl) {
      return { ok: false, status: 404, body: 'not found' } satisfies FakeResponse;
    }
    return { ok: true, status: 200, body: `body:${url}` } satisfies FakeResponse;
  });

  const caches = {
    async has(name: string) {
      return cacheStore.has(name);
    },
    async open(name: string) {
      if (options.cacheFailure === 'open') throw new Error('open');
      let entries = cacheStore.get(name);
      if (!entries) {
        entries = new Map();
        cacheStore.set(name, entries);
      }
      return {
        async put(url: string, response: FakeResponse) {
          if (options.cacheFailure === 'put') throw new Error('put');
          entries.set(url, response);
        },
        async match(request: string | FakeRequest, matchOptions?: { ignoreSearch?: boolean }) {
          if (options.cacheFailure === 'match') throw new Error('match');
          const raw = typeof request === 'string' ? request : request.url;
          const target = matchOptions?.ignoreSearch ? raw.split('?')[0]! : raw;
          for (const [key, value] of entries) {
            const keyWithoutSearch = key.split('?')[0]!;
            if (key === raw || (matchOptions?.ignoreSearch && keyWithoutSearch === target)) {
              return value;
            }
          }
          return undefined;
        },
      };
    },
    async keys() {
      return [...cacheStore.keys()];
    },
    async delete(name: string) {
      if (options.cacheFailure === 'delete') throw new Error('delete');
      return cacheStore.delete(name);
    },
  };

  const self = {
    registration: { scope: SCOPE },
    location: { origin: ORIGIN },
    clients: {
      async claim() {
        claimCalls += 1;
      },
    },
    skipWaiting() {
      skipWaitingCalls += 1;
    },
    addEventListener(type: string, listener: (event: EventLike) => void) {
      listeners.set(type, listener);
    },
  };

  const source = serviceWorkerSource(BUILD_ID, ASSETS);
  runInNewContext(source, {
    self,
    caches,
    fetch: fetchImpl,
    URL,
    Response: OfflineResponse,
  });

  async function dispatchLifecycle(type: string) {
    const pending: Promise<unknown>[] = [];
    const listener = listeners.get(type);
    listener?.({ waitUntil: (promise) => pending.push(promise) });
    await Promise.all(pending);
  }

  async function dispatchFetch(request: FakeRequest) {
    let responsePromise: Promise<unknown> | undefined;
    listeners.get('fetch')?.({
      request,
      respondWith: (promise) => {
        responsePromise = promise;
      },
    });
    return responsePromise;
  }

  function dispatchMessage(data: unknown) {
    listeners.get('message')?.({ data, waitUntil: () => {} });
  }

  return {
    cacheStore,
    fetchCalls,
    dispatchLifecycle,
    dispatchFetch,
    dispatchMessage,
    get skipWaitingCalls() {
      return skipWaitingCalls;
    },
    get claimCalls() {
      return claimCalls;
    },
  };
}

describe('generated app-shell service worker', () => {
  it('T27 precaches the shell, assets, and public files under the deployed base path', async () => {
    const worker = createWorkerHarness();
    await worker.dispatchLifecycle('install');

    const cacheName = prefix + BUILD_ID;
    const entries = worker.cacheStore.get(cacheName);
    expect(entries).toBeDefined();
    expect([...(entries?.keys() ?? [])].sort()).toEqual(
      [SCOPE, ...ASSETS.map((file) => `${SCOPE}${file}`)].sort(),
    );
    expect(worker.fetchCalls).toHaveLength(1 + ASSETS.length);
    expect(worker.fetchCalls.map((call) => call.url)).toContain(SCOPE);
    expect(worker.fetchCalls.map((call) => call.url)).toContain(`${SCOPE}assets/index-abc123.js`);
    expect(worker.fetchCalls.every((call) => call.init?.cache === 'reload')).toBe(true);
  });

  it('T29 fails installation when a shell asset cannot be precached', async () => {
    const failingUrl = `${SCOPE}assets/index-abc123.js`;
    const worker = createWorkerHarness({ failingUrl });
    await expect(worker.dispatchLifecycle('install')).rejects.toThrow(
      `Precache failed: ${failingUrl} (404)`,
    );
  });

  it('T34 removes only obsolete caches for this scope on activation and claims clients', async () => {
    const worker = createWorkerHarness({
      existingCaches: [
        prefix + 'old',
        prefix + 'previous',
        'studydesk-shell-old',
        'unrelated-cache',
      ],
    });
    await worker.dispatchLifecycle('activate');
    expect(worker.cacheStore.has(prefix + 'old')).toBe(false);
    expect(worker.cacheStore.has(prefix + 'previous')).toBe(true);
    expect(worker.cacheStore.has('studydesk-shell-old')).toBe(true);
    expect(worker.cacheStore.has('unrelated-cache')).toBe(true);
    expect(worker.claimCalls).toBe(1);
  });

  it('skips waiting only when the update prompt posts SKIP_WAITING', () => {
    const worker = createWorkerHarness();
    worker.dispatchMessage({ type: 'OTHER' });
    expect(worker.skipWaitingCalls).toBe(0);
    worker.dispatchMessage({ type: 'SKIP_WAITING' });
    expect(worker.skipWaitingCalls).toBe(1);
  });

  it('serves the cached app shell for navigations while offline', async () => {
    const worker = createWorkerHarness();
    await worker.dispatchLifecycle('install');
    worker.fetchCalls.length = 0;

    const response = (await worker.dispatchFetch({
      method: 'GET',
      mode: 'navigate',
      url: `${SCOPE}today?view=upcoming`,
    })) as FakeResponse | undefined;
    expect(response?.body).toBe(`body:${SCOPE}`);
    expect(worker.fetchCalls).toHaveLength(0);
  });

  it('returns an explanatory offline page when the shell was never cached', async () => {
    const worker = createWorkerHarness({ fetchFailure: true });
    const response = (await worker.dispatchFetch({
      method: 'GET',
      mode: 'navigate',
      url: `${SCOPE}today`,
    })) as OfflineResponse | undefined;
    expect(response?.status).toBe(503);
    expect(response?.body).toContain('StudyDesk is offline');
  });

  it('serves cached internal static assets ignoring query strings', async () => {
    const worker = createWorkerHarness();
    await worker.dispatchLifecycle('install');
    worker.fetchCalls.length = 0;

    const response = (await worker.dispatchFetch({
      method: 'GET',
      url: `${SCOPE}assets/index-abc123.js?v=2`,
    })) as FakeResponse | undefined;
    expect(response?.body).toBe(`body:${SCOPE}assets/index-abc123.js`);
    expect(worker.fetchCalls).toHaveLength(0);
  });

  it('T35 ignores non-GET, cross-origin, and unknown static requests', async () => {
    const worker = createWorkerHarness();
    await worker.dispatchLifecycle('install');

    expect(
      await worker.dispatchFetch({ method: 'POST', url: `${SCOPE}assets/index-abc123.js` }),
    ).toBeUndefined();
    expect(
      await worker.dispatchFetch({ method: 'GET', url: 'https://other.example/assets/index.js' }),
    ).toBeUndefined();
    expect(
      await worker.dispatchFetch({ method: 'GET', url: `${SCOPE}assets/unknown.js` }),
    ).toBeUndefined();
  });
});

describe('PWA static assets and theme metadata', () => {
  const root = process.cwd();
  const indexHtml = readFileSync(resolve(root, 'index.html'), 'utf8');
  const manifest = JSON.parse(
    readFileSync(resolve(root, 'public', 'manifest.webmanifest'), 'utf8'),
  ) as Record<string, unknown>;

  it('aligns the manifest colours and scope with the Dark Glass default', () => {
    expect(manifest.theme_color).toBe('#060607');
    expect(manifest.background_color).toBe('#060607');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    expect(manifest.display).toBe('standalone');
    expect(indexHtml).toContain('<link rel="manifest" href="./manifest.webmanifest" />');
  });

  it('uses one runtime-synced theme-color meta tag at the Dark Glass default', () => {
    const themeMetaTags = indexHtml.match(/<meta\s+name="theme-color"[^>]*>/g) ?? [];
    expect(themeMetaTags).toHaveLength(1);
    expect(themeMetaTags[0]).toContain('content="#060607"');
    expect(themeMetaTags[0]).not.toContain('media=');
    expect(indexHtml).not.toContain('#151714');
    expect(indexHtml).toContain('--boot-bg: #060607;');
    expect(indexHtml).not.toContain('--boot-bg: #151714;');
  });
});

it('T28 fingerprints the worker generation and precache list', () => {
  expect(serviceWorkerSource('a', ASSETS)).not.toBe(serviceWorkerSource('b', ASSETS));
  expect(serviceWorkerSource('a', ASSETS)).not.toBe(
    serviceWorkerSource('a', [...ASSETS, 'new.js']),
  );
});
it('T29 removes only the failed generation after partial writes', async () => {
  const worker = createWorkerHarness({
    existingCaches: [prefix + 'previous'],
    failingUrl: SCOPE + ASSETS[0],
  });
  await expect(worker.dispatchLifecycle('install')).rejects.toThrow();
  expect([...worker.cacheStore.keys()]).toEqual([prefix + 'previous']);
});
it.each(['open', 'match'] as const)(
  'T30 T31 T32 T33 handles cache %s failure with and without network',
  async (cacheFailure) => {
    const worker = createWorkerHarness({ cacheFailure });
    const nav = { method: 'GET', mode: 'navigate', url: SCOPE + 'today' };
    expect(await worker.dispatchFetch(nav)).toMatchObject({ status: 200 });
    expect(await worker.dispatchFetch({ method: 'GET', url: SCOPE + ASSETS[0] })).toMatchObject({
      status: 200,
    });
    expect(
      await createWorkerHarness({ cacheFailure, fetchFailure: true }).dispatchFetch(nav),
    ).toMatchObject({ status: 503 });
  },
);
it('T34 cleanup failures do not block activation', async () => {
  const w = createWorkerHarness({
    existingCaches: [prefix + 'a', prefix + 'b'],
    cacheFailure: 'delete',
  });
  await w.dispatchLifecycle('activate');
  expect(w.claimCalls).toBe(1);
});
it('T35 does not intercept private or out-of-scope requests', async () => {
  const w = createWorkerHarness();
  for (const url of [SCOPE + 'backup.zip', SCOPE + 'api/profile', ORIGIN + '/other/app.js'])
    expect(await w.dispatchFetch({ method: 'GET', url })).toBeUndefined();
});
