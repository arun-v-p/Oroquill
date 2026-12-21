import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildCspPolicy, computeInlineScriptHashes } from '../scripts/csp-policy.mjs';
import { extractPolicy, verifyCspHtml } from '../scripts/verify-csp.mjs';

const PROJECT_URL = 'https://abcdefghijklmnopqrst.supabase.co';

function pageWithPolicy(policy: string): string {
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"><script>boot()</script></head></html>`;
}

describe('computeInlineScriptHashes', () => {
  it('hashes inline script content exactly as shipped', () => {
    const script = `\n      (function () { var x = 1; })();\n    `;
    const html = `<head><script>${script}</script></head>`;
    const expected = `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;
    expect(computeInlineScriptHashes(html)).toEqual([expected]);
  });

  it('skips external scripts and empty inline blocks', () => {
    const html = [
      '<script src="/assets/app.js"></script>',
      '<script type="module" crossorigin src="/assets/index.js"></script>',
      '<script>   </script>',
      '<script>real code</script>',
    ].join('\n');
    const hashes = computeInlineScriptHashes(html);
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/=]+'$/);
  });
});

describe('buildCspPolicy', () => {
  const policy = buildCspPolicy({
    supabaseUrl: PROJECT_URL,
    scriptHashes: ["'sha256-AAAA'"],
  });

  it('locks the baseline down to self', () => {
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("worker-src 'self'");
    expect(policy).toContain("manifest-src 'self'");
    expect(policy).toContain("font-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'self'");
    expect(policy).toContain("form-action 'self'");
  });

  it('allows only hashed inline scripts, never unsafe-inline', () => {
    expect(policy).toContain("script-src 'self' 'sha256-AAAA'");
    expect(policy).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('permits the inline styles the app genuinely needs', () => {
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
  });

  it('supports attachment previews and object URLs', () => {
    expect(policy).toContain('img-src');
    expect(policy).toContain('blob:');
    expect(policy).toContain("frame-src 'self' blob:");
  });

  it('targets the exact Supabase REST and Realtime origins', () => {
    expect(policy).toContain(
      `connect-src 'self' ${PROJECT_URL} wss://abcdefghijklmnopqrst.supabase.co`,
    );
  });

  it('omits Supabase origins when the build is unconfigured', () => {
    const unconfigured = buildCspPolicy({ supabaseUrl: undefined, scriptHashes: [] });
    expect(unconfigured).toContain("connect-src 'self'");
    expect(unconfigured).not.toContain('supabase');
  });

  it('ignores malformed Supabase URLs instead of widening connect-src', () => {
    const malformed = buildCspPolicy({
      supabaseUrl: 'http://localhost:54321',
      scriptHashes: [],
    });
    expect(malformed).not.toContain('localhost');
  });

  it('never widens to Google OAuth endpoints', () => {
    // Google sign-in is a top-level redirect, which CSP does not govern.
    expect(policy).not.toContain('accounts.google.com');
    expect(policy).not.toContain('google');
  });
});

describe('verifyCspHtml', () => {
  const scriptHashes = computeInlineScriptHashes('<script>boot()</script>');
  const configuredPolicy = buildCspPolicy({ supabaseUrl: PROJECT_URL, scriptHashes });
  const unconfiguredPolicy = buildCspPolicy({ supabaseUrl: undefined, scriptHashes });

  it('T11 accepts a configured build only when the exact Supabase connect-src matches', () => {
    const html = pageWithPolicy(configuredPolicy);
    expect(extractPolicy(html)).toBe(configuredPolicy);
    expect(verifyCspHtml(html, { supabaseUrl: PROJECT_URL })).toEqual([]);
    expect(verifyCspHtml(html, { supabaseUrl: PROJECT_URL, requireSupabase: true })).toEqual([]);
  });

  it('T13 fails closed when a built Supabase policy is verified without its environment', () => {
    const problems = verifyCspHtml(pageWithPolicy(configuredPolicy));
    expect(problems.join('\n')).toMatch(/Supabase origins.*not provided/i);
    expect(problems.join('\n')).toMatch(/connect-src must be exactly 'self'/i);
  });

  it('T12 accepts an unconfigured build when Supabase configuration is optional', () => {
    expect(verifyCspHtml(pageWithPolicy(unconfiguredPolicy))).toEqual([]);
  });

  it('requires Supabase configuration when verification is marked as production', () => {
    const problems = verifyCspHtml(pageWithPolicy(unconfiguredPolicy), {
      requireSupabase: true,
    });
    expect(problems.join('\n')).toMatch(/VITE_SUPABASE_URL is required/i);
  });

  it('rejects malformed or mismatched Supabase verification environments', () => {
    const html = pageWithPolicy(configuredPolicy);
    const malformed = verifyCspHtml(html, { supabaseUrl: 'not-a-url' });
    expect(malformed.join('\n')).toMatch(/VITE_SUPABASE_URL/);
    const mismatch = verifyCspHtml(html, {
      supabaseUrl: 'https://zyxwvutsrqponmlkjihg.supabase.co',
    });
    expect(mismatch.join('\n')).toMatch(/connect-src is missing the Supabase origin/);
  });

  it('rejects unresolved placeholders, unsafe script contexts, and widened OAuth policy', () => {
    expect(verifyCspHtml('__STUDYDESK_CSP__')).toContain('CSP placeholder was not resolved');
    const unsafe = configuredPolicy.replace(
      "script-src 'self'",
      "script-src 'self' 'unsafe-inline'",
    );
    expect(verifyCspHtml(pageWithPolicy(unsafe), { supabaseUrl: PROJECT_URL }).join('\n')).toMatch(
      /unsafe-inline/,
    );
    const widened = `${configuredPolicy}; connect-src 'self' https://accounts.google.com`;
    expect(verifyCspHtml(pageWithPolicy(widened), { supabaseUrl: PROJECT_URL }).join('\n')).toMatch(
      /accounts\.google\.com/,
    );
  });
});

it('T15 rejects stale hashes', () => {
  const html = pageWithPolicy(
    buildCspPolicy({ scriptHashes: computeInlineScriptHashes('<script>old()</script>') }),
  );
  expect(verifyCspHtml(html)).not.toEqual([]);
});
it('T16 rejects duplicate policies, extra sources, missing directives and late meta', () => {
  const policy = buildCspPolicy({
    scriptHashes: computeInlineScriptHashes('<script>boot()</script>'),
  });
  for (const html of [
    pageWithPolicy(policy + "; default-src 'self'"),
    pageWithPolicy(policy.replace("worker-src 'self'", "worker-src 'self' *")),
    pageWithPolicy(policy.replace("manifest-src 'self'; ", '')),
    pageWithPolicy(policy).replace('<head>', '<head><script src="a.js"></script>'),
    pageWithPolicy(policy).repeat(2),
  ])
    expect(verifyCspHtml(html)).not.toEqual([]);
});

describe('B6 public descriptions', () => {
  it.each([
    ['T07', 'name="description"'],
    ['T08', 'property="og:description"'],
    ['T09', 'name="twitter:description"'],
  ])('%s states the v1 storage policy in %s', (_, attribute) => {
    const doc = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    const tags = doc.head.querySelectorAll<HTMLMetaElement>('meta[' + attribute + ']');
    expect(tags).toHaveLength(1);
    const description = tags[0]!.content;
    expect(description).toMatch(/records stay in this browser/i);
    expect(description).toMatch(/cloud record sync is disabled in v1/i);
    expect(description).toMatch(/manual ZIP backups/i);
    expect(description).not.toMatch(/optional|automatically/i);
  });
});
