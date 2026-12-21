// Post-build verification that the shipped HTML carries a complete,
// resolved Content-Security-Policy. Complements tests/csp.test.ts (which
// covers the builder) by catching build-time drift: HTML minification
// changes, placeholder leaks, missing policy pages, or a Supabase origin that
// does not match the build's environment.
//
// Usage: node scripts/verify-csp.mjs dist [more dirs...]
//        [--require-supabase]  (or REQUIRE_SUPABASE_CSP=true)
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateSupabaseUrl } from './validate-supabase-env.mjs';

import { JSDOM } from 'jsdom';

import { buildCspPolicy, computeInlineScriptHashes, redirectPolicy } from './csp-policy.mjs';
import { resolveBase, renderNotFoundHtml } from './site-base.mjs';

/**
 * Collect every HTML document under a directory (recursive).
 * @param {string} dir
 * @returns {string[]}
 */
function collectHtml(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectHtml(full));
    else if (/\.html$/i.test(entry)) out.push(full);
  }
  return out;
}

/**
 * @param {string} html
 * @returns {string | null}
 */
export function extractPolicy(html) {
  const document = new JSDOM(html).window.document;
  const metas = document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]');
  const meta = metas[0];
  if (
    metas.length !== 1 ||
    !document.head.contains(meta) ||
    document.querySelector('script,meta[http-equiv="Content-Security-Policy" i]') !== meta
  )
    return null;
  return meta.content;
}

/**
 * @param {string} policy
 * @param {string} name
 * @returns {string | null}
 */
function directiveValue(policy, name) {
  const match = policy.match(new RegExp(`(?:^|;\\s*)${name}\\s+([^;]+)`));
  return match?.[1]?.trim() ?? null;
}

/**
 * @param {string} html
 * @param {{ supabaseUrl?: string, requireSupabase?: boolean }} [options]
 * @returns {string[]} Problems found in this document (empty = clean).
 */
export function verifyCspHtml(
  html,
  { supabaseUrl, requireSupabase = false, redirect = false } = {},
) {
  const problems = [];
  if (html.includes('__STUDYDESK_CSP__')) {
    problems.push('CSP placeholder was not resolved');
    return problems;
  }
  const policy = extractPolicy(html);
  if (!policy) {
    problems.push('no Content-Security-Policy meta tag found');
    return problems;
  }
  const scriptHashes = computeInlineScriptHashes(html);
  if (!scriptHashes.length) problems.push('expected an inline script');
  const expected = redirect
    ? redirectPolicy(scriptHashes)
    : buildCspPolicy({ supabaseUrl, scriptHashes });
  if (policy !== expected) problems.push('unexpected directives or inline script hashes');
  if (redirect) return problems;
  if (/script-src[^;]*'unsafe-inline'/.test(policy)) {
    problems.push("script-src must not allow 'unsafe-inline'");
  }
  if (policy.includes('accounts.google.com')) {
    problems.push('policy must not widen to accounts.google.com (OAuth is a top-level redirect)');
  }

  const declaredUrl = typeof supabaseUrl === 'string' ? supabaseUrl.trim() : '';
  if (requireSupabase && declaredUrl === '') {
    problems.push('VITE_SUPABASE_URL is required for this verification but was not provided');
  }
  const connectSrc = directiveValue(policy, 'connect-src');
  if (declaredUrl !== '') {
    const verdict = validateSupabaseUrl(declaredUrl);
    if (!verdict.ok) {
      problems.push(`VITE_SUPABASE_URL ${verdict.reason}`);
    } else {
      const { origin, host } = new URL(declaredUrl);
      const expected = `'self' ${origin} wss://${host}`;
      if (connectSrc !== expected) {
        problems.push(`connect-src is missing the Supabase origin for ${origin}`);
      }
    }
  } else {
    // Fail closed: an unconfigured build must have no Supabase origin, and a
    // configured build must never skip verification because the env was absent.
    if (connectSrc !== "'self'") {
      problems.push(
        "connect-src must be exactly 'self' when VITE_SUPABASE_URL is not provided to verification",
      );
    }
    if (/supabase\.co/i.test(policy)) {
      problems.push(
        'CSP contains Supabase origins but VITE_SUPABASE_URL was not provided to verification',
      );
    }
  }
  return problems;
}

/**
 * @param {string} file
 * @param {{ supabaseUrl?: string, requireSupabase?: boolean }} [options]
 * @returns {string[]} Problems found in this file (empty = clean).
 */
function verifyFile(file, options) {
  const html = readFileSync(file, 'utf8');
  const redirect = file === options.redirectPath;
  const problems = verifyCspHtml(html, { ...options, redirect });
  if (redirect && html !== renderNotFoundHtml(options.base))
    problems.push('404 redirect differs from expected deployment base');
  return problems;
}

/**
 * @returns {number} Process exit code.
 */
async function runCli() {
  const { loadEnv } = await import('vite');
  const args = process.argv.slice(2);
  const requireSupabase =
    args.includes('--require-supabase') ||
    process.env.REQUIRE_SUPABASE_CSP === 'true' ||
    process.env.REQUIRE_SUPABASE_CSP === '1';
  const dirs = args.filter((arg) => !arg.startsWith('--'));
  if (dirs.length === 0) dirs.push('dist');
  const env = loadEnv('production', process.cwd());
  const base = resolveBase({ ...process.env, ...env });
  const files = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      console.error('::error::Missing build directory');
      return 1;
    }
    const found = collectHtml(dir);
    for (const entry of ['index.html', 'privacy/index.html', 'terms/index.html', '404.html']) {
      if (!found.includes(join(dir, entry))) {
        console.error('::error::Missing ' + entry);
        return 1;
      }
    }
    for (const file of found) files.push({ file, redirectPath: join(dir, '404.html') });
  }
  const options = { supabaseUrl: env.VITE_SUPABASE_URL, requireSupabase, base };
  let failures = 0;
  for (const { file, redirectPath } of files) {
    const problems = verifyFile(file, { ...options, redirectPath });
    if (problems.length > 0) {
      failures += 1;
      for (const problem of problems) console.error(`::error::${file}: ${problem}.`);
    } else {
      console.log(`CSP verified: ${file}`);
    }
  }
  return failures > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runCli());
}
