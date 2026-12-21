import { computeInlineScriptHashes, redirectPolicy } from './csp-policy.mjs';
// Deployment base-path and site-URL derivation shared by the Vite config and
// the GitHub Pages 404 fallback entry.

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string} Vite base path, always derived unless explicitly overridden.
 */
export function resolveBase(env = process.env) {
  if (env.VITE_BASE) return normalizePathBase(env.VITE_BASE);
  if (env.VITE_SITE_URL) return normalizePathBase(new URL(env.VITE_SITE_URL).pathname);
  const repo = env.GITHUB_REPOSITORY; // "owner/name"
  if (!repo) return '/';
  const [owner, name] = repo.split('/');
  if (!owner || !name) return '/';
  // "<owner>.github.io" repos are served from the root.
  if (name.toLowerCase() === `${owner.toLowerCase()}.github.io`) return '/';
  return normalizePathBase(name);
}

/**
 * Public site URL used by the %VITE_SITE_URL% tokens in index.html (canonical,
 * og:url, og:image, twitter:image). Set it in .env.local to point the app at a
 * client's own domain; otherwise it is derived from the repository so the build
 * never emits an unsubstituted token.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function resolveSiteUrl(env = process.env) {
  const base = resolveBase(env);
  if (env.VITE_SITE_URL) {
    const url = new URL(env.VITE_SITE_URL);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      normalizePathBase(url.pathname) !== base
    )
      throw new Error('VITE_SITE_URL must be a public site URL matching the deployment base.');
    return url.origin + base;
  }
  const [owner, repo] = (env.GITHUB_REPOSITORY ?? '').split('/');
  return (owner && repo ? 'https://' + owner + '.github.io' : 'http://localhost:3000') + base;
}

/**
 * Normalizes a path base for GitHub Pages routing (leading and trailing slash).
 * @param {string} base
 * @returns {string}
 */
function normalizePathBase(base) {
  const trimmed = base.trim();
  if (trimmed === '/') return '/';
  if (
    !/^\/?[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*\/?$/.test(trimmed) ||
    trimmed.split('/').some((part) => part === '.' || part === '..')
  )
    throw new Error('Invalid deployment base path');
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * GitHub Pages serves 404.html for unknown paths. The entry preserves the deep
 * link and routes it to the app shell for the current build's base path instead
 * of hardcoding "/StudyDesk/", so renamed repos, custom domains, and user sites
 * keep working.
 * @param {string} base Vite base path (for example "/" or "/StudyDesk/").
 * @returns {string} Complete 404.html document.
 */
export function renderNotFoundHtml(base) {
  const target = normalizePathBase(base);
  const targetLiteral = JSON.stringify(target).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>StudyDesk - page not found</title>
    <script>
      (function () {
        var target = ${targetLiteral};
        if (location.pathname !== target) {
          var route = location.pathname.startsWith(target)
            ? location.pathname.slice(target.length)
            : '';
          if (!location.pathname.startsWith(target) || /^(?:\\/|\\\\)/.test(route)) {
            location.replace(target);
            return;
          }
          location.replace(
            target +
              '?studydesk-path=' +
              encodeURIComponent('/' + route + location.search + location.hash),
          );
        }
      })();
    </script>
  </head>
  <body></body>
</html>
`;
  const policy = redirectPolicy(computeInlineScriptHashes(html));
  return html.replace(
    '<head>',
    '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">',
  );
}
