import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectFiles, scanForSecrets } from '../scripts/scan-dist-secrets.mjs';

/** Synthetic fixtures only — no real credential material is used in tests. */
const FAKE_SECRET = `sb_secret_${'0123456789abcdefghij'}`;
const FAKE_GOOGLE_SECRET = `GOCSPX-${'0123456789abcdefghij'}`;

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return [encode({ alg: 'HS256', typ: 'JWT' }), encode(payload), 'c2lnbmF0dXJlLXNlZ21lbnQ'].join(
    '.',
  );
}

describe('scanForSecrets', () => {
  it('flags a secret-shaped Supabase key', () => {
    const findings = scanForSecrets(`const k="${FAKE_SECRET}";export default k;`);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.pattern).toMatch(/secret key/i);
  });

  it('does not flag the bare key-format classifier literal in supabase-js', () => {
    const libraryCode =
      'const isSecret = r => r.startsWith("sb_secret_") || r.startsWith("sb_publishable_");';
    expect(scanForSecrets(libraryCode)).toEqual([]);
  });

  it('flags a Google OAuth client secret', () => {
    const findings = scanForSecrets(`client_secret: "${FAKE_GOOGLE_SECRET}"`);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.pattern).toMatch(/Google/i);
  });

  it('flags a service-role JWT', () => {
    const findings = scanForSecrets(fakeJwt({ role: 'service_role' }));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.pattern).toMatch(/service-role/i);
  });

  it('flags unexpected JWT-shaped strings', () => {
    const findings = scanForSecrets(fakeJwt({ email: 'someone@example.com' }));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.pattern).toMatch(/JWT/i);
  });

  it('T24 does not flag a legacy anon JWT', () => {
    expect(scanForSecrets(fakeJwt({ role: 'anon' }))).toEqual([]);
  });

  it('passes clean bundle content, including partial prefixes', () => {
    const clean = [
      'const url = "https://abcdefghijklmnopqrst.supabase.co";',
      'const key = "sb_publishable_0123456789abcdefghij";',
      'const classifier = "sb_secret_";',
      'const eyebrow = "eyJ";',
    ].join('\n');
    expect(scanForSecrets(clean)).toEqual([]);
  });

  it('reports the offset without exposing matched content', () => {
    const text = `prefix "${FAKE_SECRET}" suffix`;
    const finding = scanForSecrets(text)[0];
    expect(finding?.index).toBe(8);
  });

  it('T23 covers emitted source maps (.map) in directory collection and scanning', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studydesk-scan-'));
    try {
      mkdirSync(join(dir, 'assets'));
      const mapFile = join(dir, 'assets', 'index-abc.js.map');
      writeFileSync(
        mapFile,
        JSON.stringify({ version: 3, sources: ['../../src/x.ts'], sourcesContent: [FAKE_SECRET] }),
      );
      writeFileSync(join(dir, 'icon.png'), 'not scannable');

      const files = collectFiles(dir);
      expect(files).toEqual([mapFile]);
      const findings = files.flatMap((file) => scanForSecrets(readFileSync(file, 'utf8')));
      expect(findings).toHaveLength(1);
      expect(findings[0]?.pattern).toMatch(/secret key/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

it('T17 T25 T26 rejects incomplete output, maps and secrets without echoing values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-artifacts-'));
  const run = (script = 'scan-dist-secrets') =>
    spawnSync(process.execPath, ['scripts/' + script + '.mjs', dir], { encoding: 'utf8' });
  try {
    expect(run().status).toBe(1);
    writeFileSync(join(dir, 'index.html'), '<html></html>');
    expect(run('verify-csp').stderr).toContain('Missing privacy/index.html');
    writeFileSync(join(dir, 'main.js'), 'const key="sb_publishable_abcdefghijabcdefghij"');
    expect(run().status).toBe(0);
    for (const name of ['manifest.webmanifest', 'config.json', 'mark.svg', 'app.js.map']) {
      const path = join(dir, name);
      writeFileSync(path, FAKE_SECRET);
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('possible');
      expect(result.stderr).not.toContain(FAKE_SECRET);
      writeFileSync(path, '{}');
    }
    expect(run().stderr).toContain('Source map');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 20000);

it('B6 T10 T16 emits accurate policy descriptions and no sync RPCs even with staging flags in production', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sd-production-'));
  const ref = 'abcdefghijklmnopqrst';
  try {
    const build = spawnSync(
      process.execPath,
      [
        'node_modules/vite/bin/vite.js',
        'build',
        '--mode',
        'production',
        '--outDir',
        dir,
        '--logLevel',
        'error',
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_ENV: 'production',
          VITE_ENABLE_RECORD_SYNC: 'true',
          VITE_RECORD_SYNC_STAGING_REF: ref,
          VITE_SUPABASE_URL: 'https://' + ref + '.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + ref,
        },
      },
    );
    expect(build.status, build.stderr).toBe(0);
    const tagline = 'Give your learning a landscape.';
    const home = new DOMParser().parseFromString(
      readFileSync(join(dir, 'index.html'), 'utf8'),
      'text/html',
    );
    expect(home.title).toBe('Oroquill — Academic Workspace');
    expect(home.querySelector('meta[name="description"]')?.getAttribute('content')).toContain(
      tagline,
    );
    for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
      expect(home.querySelector(selector)?.getAttribute('content')).toBe('Oroquill — ' + tagline);
    }
    expect(home.documentElement.outerHTML.split(tagline)).toHaveLength(4);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.webmanifest'), 'utf8'));
    expect(manifest).toMatchObject({ name: 'Oroquill', short_name: 'Oroquill' });
    expect(manifest.description).not.toContain(tagline);
    for (const [route, title] of [
      ['privacy', 'Privacy Policy'],
      ['terms', 'Terms of Service'],
    ] as const) {
      const html = readFileSync(join(dir, route, 'index.html'), 'utf8');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.title).toBe('Oroquill | ' + title);
      expect(html).not.toContain(tagline);
      const tags = doc.head.querySelectorAll<HTMLMetaElement>(
        'meta[name="description"],meta[property="og:description"],meta[name="twitter:description"]',
      );
      expect(tags).toHaveLength(3);
      for (const tag of Array.from(tags)) {
        expect(tag.content).toContain(title);
        expect(tag.content).toContain('records stored in this browser');
        expect(tag.content).toContain('manual ZIP backups');
        expect(tag.content).toContain('Cloud record sync is disabled in v1');
        expect(tag.content).not.toMatch(/optional|automatically/i);
      }
    }
    const scripts = collectFiles(dir).filter((file) => /\.m?js$/.test(file));
    expect(scripts.some((file) => file.endsWith('sw.js'))).toBe(true);
    expect(scripts.some((file) => file.includes('index-'))).toBe(true);
    for (const file of scripts)
      expect(/f18_(apply|pull|ack)_v1/.test(readFileSync(file, 'utf8')), file).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60000);
