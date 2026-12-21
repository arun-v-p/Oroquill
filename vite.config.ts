import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';
import { configDefaults } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json';
import { resolveBase, resolveSiteUrl, renderNotFoundHtml } from './scripts/site-base.mjs';
import { validatePublishableKey, validateSupabaseUrl } from './scripts/validate-supabase-env.mjs';
import { buildCspPolicy, computeInlineScriptHashes } from './scripts/csp-policy.mjs';
import { APP_SHELL_PUBLIC_FILES, serviceWorkerSource } from './scripts/app-shell-sw.mjs';

/**
 * Fail-closed guard: a build must never bake a secret-shaped Supabase value
 * into the public bundle. Unconfigured builds (PRs, unconfigured dev) are
 * valid; any present value is validated against the same rules the deploy
 * workflow enforces.
 */
function validateSupabaseEnv(): Plugin {
  return {
    name: 'studydesk-validate-supabase-env',
    apply: 'build',
    configResolved(config) {
      const url = config.env.VITE_SUPABASE_URL as string | undefined;
      const key = config.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
      if (!url && !key) return;
      const verdicts = [
        ['VITE_SUPABASE_URL', validateSupabaseUrl(url)],
        ['VITE_SUPABASE_PUBLISHABLE_KEY', validatePublishableKey(key)],
      ] as const;
      const problems = verdicts
        .filter(([, verdict]) => !verdict.ok)
        .map(([name, verdict]) => `${name} ${verdict.ok ? '' : verdict.reason}`);
      if (problems.length > 0) {
        throw new Error(
          `Invalid Supabase build configuration (values are never echoed): ${problems.join('; ')}.`,
        );
      }
    },
  };
}

/**
 * Content Security Policy, delivered as a <meta> tag (GitHub Pages cannot
 * set HTTP headers). A placeholder is injected into <head> during HTML
 * transformation, then resolved in writeBundle by rewriting the FINAL built
 * dist/index.html from disk — inline-script hashes must match the minified
 * output, which only exists once the bundle has been written. This plugin is
 * ordered BEFORE policyRouteEntries() so the /privacy and /terms pages copy
 * the already-resolved document.
 *
 * Dev server and the single-file preview build are untouched: dev injects an
 * inline React preamble, and the preview bundle inlines every script.
 */
function contentSecurityPolicy(): Plugin {
  let supabaseUrl: string | undefined;
  let outputDir = '';
  return {
    name: 'studydesk-content-security-policy',
    apply: 'build',
    configResolved(config) {
      supabaseUrl = config.env.VITE_SUPABASE_URL as string | undefined;
      outputDir = resolve(config.root, config.build.outDir);
    },
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="__STUDYDESK_CSP__">`,
      );
    },
    writeBundle() {
      const indexPath = resolve(outputDir, 'index.html');
      const html = readFileSync(indexPath, 'utf8');
      if (!html.includes('__STUDYDESK_CSP__')) {
        throw new Error('The Content-Security-Policy placeholder was not found in the built HTML.');
      }
      const scriptHashes = computeInlineScriptHashes(html);
      const policy = buildCspPolicy({ supabaseUrl, scriptHashes });
      const resolved = html.replace('__STUDYDESK_CSP__', policy);
      writeFileSync(indexPath, resolved);
    },
  };
}

function policyRouteEntries(base: string, siteUrl: string): Plugin {
  let outputDir = '';
  const pages = [
    {
      path: 'privacy',
      title: 'Oroquill | Privacy Policy',
      description:
        'Oroquill Privacy Policy covers account access, records stored in this browser and manual ZIP backups. Cloud record sync is disabled in v1.',
    },
    {
      path: 'terms',
      title: 'Oroquill | Terms of Service',
      description:
        'Oroquill Terms of Service cover account use, records stored in this browser and your responsibility for manual ZIP backups. Cloud record sync is disabled in v1.',
    },
  ];

  return {
    name: 'studydesk-policy-route-entries',
    apply: 'build',
    configResolved(config) {
      outputDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      const source = readFileSync(resolve(outputDir, 'index.html'), 'utf8');

      for (const page of pages) {
        const canonical = new URL(page.path, siteUrl).href;
        const html = source
          .replace('<head>', `<head>\n    <base href="${base}">`)
          .replace(/<title>[^<]*<\/title>/, `<title>${page.title}</title>`)
          .replace(
            /(<link rel="canonical" href=")[^"]*(")/,
            (_match, prefix, suffix) => `${prefix}${canonical}${suffix}`,
          )
          .replace(
            /(<meta\s+(?:property="og:description"|name="(?:twitter:)?description")\s+content=")[^"]*(")/g,
            (_match, prefix, suffix) => `${prefix}${page.description}${suffix}`,
          )
          .replace(
            /(<meta property="og:url" content=")[^"]*(")/,
            (_match, prefix, suffix) => `${prefix}${canonical}${suffix}`,
          )
          .replace(
            /(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*(")/g,
            (_match, prefix, suffix) => `${prefix}${page.title}${suffix}`,
          );
        const pageDir = resolve(outputDir, page.path);
        mkdirSync(pageDir, { recursive: true });
        writeFileSync(resolve(pageDir, 'index.html'), html);
      }
    },
  };
}

function appShellServiceWorker(): Plugin {
  let outputDir = '';
  let publicDir = '';
  return {
    name: 'studydesk-app-shell-service-worker',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
      outputDir = resolve(config.root, config.build.outDir);
    },
    // Run after the CSP and legal pages have been written. Fingerprint the shipped bytes.
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(_options, bundle) {
        const files = Object.entries(bundle)
          .filter(([name]) => {
            // The document is already cached at the registration root.
            if (!/\.(?:js|css|woff2|svg|png|webmanifest)$/.test(name)) return false;
            const output = bundle[name];
            return output?.type === 'asset' || output?.type === 'chunk';
          })
          .sort(([left], [right]) => left.localeCompare(right));
        const hash = createHash('sha256');
        for (const [name, output] of files) {
          hash.update(name);
          hash.update('\0');
          if (output?.type === 'asset') hash.update(output.source);
          else if (output?.type === 'chunk') hash.update(output.code);
          hash.update('\0');
        }
        hash.update(readFileSync(resolve(outputDir, 'index.html')));
        const publicFiles = [...APP_SHELL_PUBLIC_FILES];
        for (const file of publicFiles) {
          hash.update(file);
          hash.update(readFileSync(resolve(publicDir, file)));
        }
        const urls = [...files.map(([name]) => name), ...publicFiles];
        hash.update(serviceWorkerSource('__BUILD_ID__', urls));
        const buildId = hash.digest('hex').slice(0, 16);
        writeFileSync(resolve(outputDir, 'sw.js'), serviceWorkerSource(buildId, urls));
      },
    },
  };
}

/**
 * GitHub Pages serves 404.html for unknown paths. Emit it from the derived
 * base path so renamed repositories, custom domains, and user pages all route
 * back into their own app shell instead of a hardcoded "/StudyDesk/".
 */
function notFoundRouteEntry(base: string): Plugin {
  return {
    name: 'studydesk-not-found-route-entry',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: '404.html',
        source: renderNotFoundHtml(base),
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd()) };
  const base = resolveBase(env);
  const siteUrl = resolveSiteUrl(env);
  return {
    base,
    // Derived from package.json so backup archives always carry the real app
    // version; do not set VITE_APP_VERSION by hand (see .env.example).
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
    },
    plugins: [
      react(),
      tailwindcss(),
      validateSupabaseEnv(),
      {
        name: 'studydesk-canonical',
        transformIndexHtml: {
          order: 'pre',
          handler: (html: string) => html.split('%VITE_SITE_URL%').join(siteUrl),
        },
      },
      appShellServiceWorker(),
      notFoundRouteEntry(base),
      contentSecurityPolicy(),
      policyRouteEntries(base, siteUrl),
    ],
    server: { host: '0.0.0.0', port: 3000, strictPort: true },
    build: {
      chunkSizeWarningLimit: 250,
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            dates: ['date-fns'],
            // Loaded only by the lazy Settings page; avoid inflating the planner shell.
            supabase: ['@supabase/supabase-js'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./tests/setup.ts'],
      css: false,
      exclude: [...configDefaults.exclude, 'broker/attachments/tests/**'],
    },
  } as import('vite').UserConfig;
});
