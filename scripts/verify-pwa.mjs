// Production-format builds and an isolated, loopback-only Chromium test profile.
// Run from the repository root. Set CHROME_PATH if Chrome is outside the usual paths.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';

const base = '/Oroquill/';
const temp = mkdtempSync(join(tmpdir(), 'studydesk-pwa-'));
const profile = join(temp, 'chrome');
const chromePath =
  process.env.CHROME_PATH ||
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(existsSync) ||
  'google-chrome';

function build(name, configured) {
  const dir = join(temp, name);
  const env = {
    ...process.env,
    VITE_BASE: base,
    VITE_SITE_URL: 'https://example.test' + base,
    VITE_SUPABASE_URL: configured ? 'https://fixture.supabase.co' : '',
    VITE_SUPABASE_PUBLISHABLE_KEY: configured ? 'sb_publishable_studydesklocalfixture1234' : '',
    REQUIRE_SUPABASE_CSP: String(configured),
  };
  const run = (...args) => execFileSync(process.execPath, args, { env, stdio: 'inherit' });
  run('node_modules/vite/bin/vite.js', 'build', '--outDir', dir, '--logLevel', 'error');
  run('scripts/verify-csp.mjs', dir);
  run('scripts/scan-dist-secrets.mjs', dir);
  const worker = readFileSync(join(dir, 'sw.js'), 'utf8');
  for (const asset of readdirSync(join(dir, 'assets')).filter((f) => /\.(js|css|woff2)$/.test(f))) {
    assert.ok(worker.includes('assets/' + asset), 'missing precache asset ' + asset);
  }
  return dir;
}

const types = {
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.css': 'text/css',
  '.html': 'text/html',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};
let root,
  broken = false,
  offline = false;
const server = createServer((req, res) => {
  if (offline) {
    req.socket.destroy();
    return;
  }
  const url = new URL(req.url, 'http://localhost');
  const file = url.pathname.slice(base.length) || 'index.html';
  if (!url.pathname.startsWith(base) || !/^([\w.-]+\/)*[\w.-]+$/.test(file) || file.includes('..'))
    return res.writeHead(404).end();
  if (broken && file === 'icon-192.png') return res.writeHead(503).end();
  const found = existsSync(join(root, file));
  const path = found ? file : '404.html';
  res.writeHead(found ? 200 : 404, {
    'Content-Type': types[extname(path)] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  res.end(readFileSync(join(root, path)));
});

async function until(check, description) {
  for (let n = 0; n < 150; n++) {
    if (await check()) return;
    await wait(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function browser() {
  const file = join(profile, 'DevToolsActivePort');
  await until(() => existsSync(file), 'Chromium DevTools');
  const [port, path] = readFileSync(file, 'utf8').split(/\r?\n/);
  const ws = new WebSocket('ws://127.0.0.1:' + port + path);
  await once(ws, 'open');
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method) listeners.get(msg.sessionId)?.(msg);
    pending.get(msg.id)?.(msg);
  };
  ws.onclose = () => {
    for (const resolve of [...pending.values()]) {
      resolve({ error: { message: 'WebSocket closed' } });
    }
  };
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const key = ++id;
      const timeout = setTimeout(() => {
        pending.delete(key);
        reject(new Error('Timeout: ' + method));
      }, 20000);
      pending.set(key, (msg) => {
        clearTimeout(timeout);
        pending.delete(key);
        if (msg.error) reject(new Error(method + ': ' + msg.error.message));
        else resolve(msg.result);
      });
      ws.send(JSON.stringify({ id: key, method, params, sessionId }));
    });
  }
  async function tab(onEvent) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    if (onEvent) listeners.set(sessionId, onEvent);
    const call = (method, params) => send(method, params, sessionId);
    await call('Page.enable');
    await call('Page.addScriptToEvaluateOnNewDocument', {
      source:
        'if(location.protocol==="http:"&&sessionStorage.getItem("reloads")!==null)sessionStorage.setItem("reloads",String(1+Number(sessionStorage.getItem("reloads"))))',
    });
    await call('Network.enable');
    await call('Network.setBlockedURLs', { urls: ['*://*.supabase.co/*'] });
    async function js(expression) {
      const response = await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (response.exceptionDetails)
        throw new Error(
          response.exceptionDetails.exception?.description || 'Page evaluation failed',
        );
      return response.result.value;
    }
    const expect = (expression) => until(() => js(expression).catch(() => false), expression);
    const go = async (url) => {
      const before = await js('performance.timeOrigin');
      await call('Page.navigate', { url });
      await expect(
        'performance.timeOrigin!==' +
          before +
          ' && document.readyState==="complete" && !document.querySelector("#boot")',
      );
    };
    async function close() {
      listeners.delete(sessionId);
      await send('Target.closeTarget', { targetId });
    }
    return { js, expect, go, call, close };
  }
  return {
    tab,
    close: () => ws.close(),
    quit: () =>
      ws.readyState === WebSocket.OPEN ? send('Browser.close').catch(() => {}) : Promise.resolve(),
  };
}

async function addDemoTask({ js, expect, call }, title) {
  await js('document.querySelector(".day-actions button.add").click()');
  await expect('!!document.querySelector(".task-draft input")');
  await js(`document.querySelector('input[aria-label="New task"]').focus()`);
  await call('Input.insertText', { text: title });
  await call('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 13,
  });
  await expect(`document.body.textContent.includes(${JSON.stringify(title)})`);
}

async function verifyFirstVisitDemo(browser, url) {
  // No prior landing page, auth session, cached assets or service worker.
  const failures = [];
  function observe({ method, params }) {
    if (method === 'Runtime.exceptionThrown') {
      const { exception, text } = params.exceptionDetails;
      failures.push(exception?.description || text);
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error')
      failures.push(params.args.map((arg) => arg.value ?? arg.description).join(' '));
    if (method === 'Log.entryAdded' && params.entry.level === 'error')
      failures.push(params.entry.text);
    if (
      method === 'Network.requestWillBeSent' &&
      new URL(params.request.url).hostname.endsWith('.supabase.co')
    )
      failures.push('Unexpected Supabase request: ' + params.request.url);
  }
  const page = await browser.tab(observe);
  try {
    const { call, go, js, expect } = page;
    await call('Runtime.enable');
    await call('Log.enable');
    await go(url + '?demo');
    await expect(
      '!!document.querySelector(".demo-bar") && document.body.textContent.includes("Upcoming exams")',
    );
    assert.equal(await js('!!document.querySelector("#auth-title")'), false);
    await addDemoTask(page, 'First visitor task');
    assert.equal(await js('localStorage.length'), 0);
    assert.deepEqual(failures, []);
  } finally {
    await page.close();
  }
  console.log('First visit via ?demo with Supabase blocked passed without errors');
}

async function verify(browser, url, next) {
  await verifyFirstVisitDemo(browser, url);
  const page = await browser.tab();
  const { js, expect, go, call } = page;
  await call('Storage.clearDataForOrigin', { origin: new URL(url).origin, storageTypes: 'all' });
  await go(url);
  await expect('!!document.querySelector("#auth-title") && !!navigator.serviceWorker.controller');
  // T43 Check actual browser manifest parsing and eligibility, not OS prompt timing.
  const manifest = await call('Page.getAppManifest');
  assert.equal(manifest.url, url + 'manifest.webmanifest');
  assert.equal(manifest.errors.length, 0);
  const data = JSON.parse(manifest.data);
  for (const key of ['id', 'start_url', 'scope'])
    assert.equal(new URL(data[key], manifest.url).href, url);
  for (const size of [192, 512]) {
    const icon = data.icons.find((i) => i.sizes === size + 'x' + size);
    assert.equal(icon.type, 'image/png');
    const src = new URL(icon.src, manifest.url);
    assert.equal(src.href, url + 'icon-' + size + '.png');
    assert.deepEqual(
      await js(
        'fetch("' +
          src.href +
          '").then(async r=>{const b=await createImageBitmap(await r.blob());return [r.headers.get("content-type"),b.width,b.height]})',
      ),
      ['image/png', size, size],
    );
  }
  const eligibility = await call('Page.getInstallabilityErrors');
  assert.deepEqual(eligibility.installabilityErrors, []);
  console.log('T43 Chromium installability, manifest, scope and icons passed');
  // Enter through the public link with Supabase blocked, then verify a real reset.
  const demo = url + '?demo';
  assert.equal(await js('document.querySelector(".demo-entry").href'), demo);
  const stored = await js('JSON.stringify(localStorage)');
  await js('document.querySelector(".demo-entry").click()');
  const ready =
    'document.querySelector(".demo-bar") && document.body.textContent.includes("Upcoming exams")';
  await expect(ready);
  assert.equal(await js('location.href'), demo + '#/today');
  await addDemoTask(page, 'Demo reset check');
  const opened = await js('performance.timeOrigin');
  await js('document.querySelector(".demo-bar button").click()');
  await expect('performance.timeOrigin !== ' + opened + ' && ' + ready);
  assert.equal(await js('document.body.textContent.includes("Demo reset check")'), false);
  assert.equal(await js('JSON.stringify(localStorage)'), stored);
  console.log('Public demo entry, editing, reset and storage isolation passed');
  // Local fixture only. No live credentials or requests to an auth provider.
  const session = {
    user: { id: 'pwa-local', email: 'pwa@example.test', user_metadata: {} },
    access_token: 'local-fixture',
    refresh_token: 'local-fixture',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: 'bearer',
  };
  await js(
    'localStorage.setItem("sb-fixture-auth-token",' +
      JSON.stringify(JSON.stringify(session)) +
      ');localStorage.setItem("pwa-sentinel","keep")',
  );
  await go(url);
  const controlled =
    '!!navigator.serviceWorker.controller && !!document.querySelector("nav[aria-label=Main]")';
  await expect(controlled);
  assert.equal(await js('!!document.querySelector(".sd-notice")'), false);
  const keys = 'caches.keys().then(names=>names.filter(n=>n.startsWith("studydesk-shell-")))';
  const [first] = await js(keys);
  assert.ok(first);
  const cached = await js(
    'caches.open("' + first + '").then(c=>c.keys()).then(keys=>keys.map(k=>k.url))',
  );
  assert.ok(cached.includes(url));
  assert.ok(
    cached.some((entry) => entry.endsWith('.woff2')),
    'missing offline Newsreader',
  );
  await expect('document.fonts.load("500 24px Newsreader").then(f=>f.length===1)');
  for (const entry of cached)
    assert.ok(
      entry.startsWith(url) &&
        /^(?:|assets\/[\w.-]+\.(?:js|css)|assets\/newsreader-latin-[\w-]+\.woff2|manifest\.webmanifest|favicon\.svg|(?:favicon|apple-touch-icon|icon-192|icon-512)\.png)$/.test(
          entry.slice(url.length),
        ),
    );
  console.log('T44 controlled reload, public-only shell cache passed');
  // A signed-in fixture only. Verify actual IndexedDB recovery after malformed localStorage.
  const noteKey = 'studydesk.profile.pwa-local.studydesk.notes';
  const originalNote = JSON.stringify({
    v: 2,
    data: [
      {
        id: 'fixture',
        title: 'Snapshot fixture',
        content: 'Recovery test',
        tags: [],
        pinned: false,
        createdAt: 'now',
        updatedAt: 'now',
      },
    ],
  });
  await js('localStorage.setItem("' + noteKey + '",' + JSON.stringify(originalNote) + ')');
  await go(url + 'settings');
  await expect('!!document.querySelector(".snapshot-row button")');
  await js('localStorage.setItem("' + noteKey + '","{")');
  await go(url + 'settings');
  await expect('!!document.querySelector(".snapshot-row button")');
  await js('document.querySelector(".snapshot-row button").click()');
  await expect('!!document.querySelector(".local-recovery .dw button")');
  await js('document.querySelector(".local-recovery .dw button").click()');
  await expect('document.body.textContent.includes("Local records restored")');
  assert.equal(await js('localStorage.getItem("' + noteKey + '")'), originalNote);
  await go(url);
  await expect(controlled);
  console.log('IndexedDB snapshot and corrupt record recovery passed');
  const other = await browser.tab();
  await other.go(url);
  await other.expect(controlled);
  offline = true;
  await go(url);
  await expect(controlled);
  await go(url + 'calendar?offline=1#day');
  await expect('!!document.querySelector("[role=grid]")');
  assert.equal(await js('location.search+location.hash'), '?offline=1#day');
  offline = false;
  console.log('T45 offline root, deep link and lazy route passed');
  root = next;
  broken = true;
  const update =
    'navigator.serviceWorker.getRegistration().then(async r=>{await r.update(); return true})';
  await js(update);
  await expect('navigator.serviceWorker.getRegistration().then(r=>!r.installing&&!r.waiting)');
  assert.deepEqual(await js(keys), [first]);
  broken = false;
  await js(update);
  await expect('!!document.querySelector(".sd-notice button")');
  await js('document.querySelector(".sd-notice button:last-child").click()');
  await expect('!document.querySelector(".sd-notice")');
  assert.equal(await js('navigator.serviceWorker.getRegistration().then(r=>!!r.waiting)'), true);
  await go(url);
  await expect('!!document.querySelector(".sd-notice button")');
  await js(
    'sessionStorage.setItem("reloads","0");document.querySelector(".sd-notice button").click()',
  );
  await expect('!!document.querySelector("#auth-title")&&!!navigator.serviceWorker.controller');
  assert.equal(await js('sessionStorage.getItem("reloads")'), '1');
  assert.equal(await js('localStorage.getItem("pwa-sentinel")'), 'keep');
  assert.equal((await js(keys)).length, 2);
  console.log('T46 waiting, Later, activation and single reload passed');
  offline = true;
  await other.js('document.querySelector("a[href$=\\"/notes\\"]").click()');
  await other.expect('!!document.querySelector("input[aria-label=\\"Search notes\\"]")');
  assert.equal(await other.js('localStorage.getItem("pwa-sentinel")'), 'keep');
  console.log('T47 failed replacement, old tab lazy navigation and storage passed');
}

let child, client;
try {
  root = build('configured', true);
  const next = build('unconfigured', false);
  assert.notEqual(
    readFileSync(join(root, 'sw.js'), 'utf8'),
    readFileSync(join(next, 'sw.js'), 'utf8'),
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + base;
  child = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-background-networking',
      '--no-first-run',
      '--no-default-browser-check',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      'about:blank',
    ],
    { windowsHide: true, stdio: 'ignore' },
  );
  await once(child, 'spawn');
  client = await browser();
  await verify(client, url, next);
  console.log('T48 configured and unconfigured artifacts, CSP and dormancy verified');
} finally {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    if (client) {
      const ac = new AbortController();
      await Promise.race([
        client.quit(),
        exited,
        wait(5000, undefined, { signal: ac.signal }).catch(() => {}),
      ]);
      ac.abort();
      client.close();
    }
    if (child.exitCode === null && child.signalCode === null) {
      const ac = new AbortController();
      const done = await Promise.race([
        exited.then(() => true),
        wait(5000, false, { signal: ac.signal }).catch(() => false),
      ]);
      ac.abort();
      if (!done) {
        child.kill();
        await exited;
      }
    }
  } else {
    client?.close();
  }
  server.close();
  server.closeAllConnections();
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  } catch (err) {
    if (err?.code === 'ENOTEMPTY') {
      console.warn(`Warning: failed to remove temp dir ${temp}: ${err.message}`);
    } else {
      throw err;
    }
  }
}
