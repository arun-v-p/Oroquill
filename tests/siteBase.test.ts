import { verifyCspHtml } from '../scripts/verify-csp.mjs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { renderNotFoundHtml, resolveBase, resolveSiteUrl } from '../scripts/site-base.mjs';

function notFoundRedirect(
  html: string,
  location: { pathname: string; search: string; hash: string },
) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('404.html has no inline redirect script');
  let replaced: string | null = null;
  runInNewContext(script, {
    location: {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      replace(url: string) {
        replaced = url;
      },
    },
  });
  return replaced;
}

describe('resolveBase', () => {
  it('derives the project base path from GITHUB_REPOSITORY', () => {
    expect(resolveBase({ GITHUB_REPOSITORY: 'arun-v-p/StudyDesk' })).toBe('/StudyDesk/');
    expect(resolveBase({ GITHUB_REPOSITORY: 'some-user/custom-repo' })).toBe('/custom-repo/');
  });

  it('uses the root for user/organization pages and missing repository metadata', () => {
    expect(resolveBase({ GITHUB_REPOSITORY: 'arun-v-p/arun-v-p.github.io' })).toBe('/');
    expect(resolveBase({ GITHUB_REPOSITORY: 'Arun-V-P/Arun-V-P.GitHub.io' })).toBe('/');
    expect(resolveBase({})).toBe('/');
    expect(resolveBase({ GITHUB_REPOSITORY: 'invalid' })).toBe('/');
  });

  it('honours an explicit VITE_BASE override', () => {
    expect(resolveBase({ VITE_BASE: '/custom/', GITHUB_REPOSITORY: 'a/b' })).toBe('/custom/');
  });
});

describe('resolveSiteUrl', () => {
  it('derives the canonical site URL and honours VITE_SITE_URL', () => {
    expect(resolveSiteUrl({ GITHUB_REPOSITORY: 'arun-v-p/StudyDesk' })).toBe(
      'https://arun-v-p.github.io/StudyDesk/',
    );
    expect(resolveSiteUrl({ VITE_SITE_URL: 'https://example.test/' })).toBe(
      'https://example.test/',
    );
    expect(resolveSiteUrl({})).toBe('http://localhost:3000/');
  });
});

describe('renderNotFoundHtml', () => {
  it('embeds the supplied base path instead of a hardcoded repository name', () => {
    const custom = renderNotFoundHtml('/custom-repo/');
    expect(custom).toContain('var target = "/custom-repo/";');
    expect(custom).not.toContain('/StudyDesk/');

    const root = renderNotFoundHtml('/');
    expect(root).toContain('var target = "/";');
    expect(root).not.toContain('/StudyDesk/');
  });

  it('T21 preserves the deep-link path, query, and hash inside the derived base', () => {
    const html = renderNotFoundHtml('/StudyDesk/');
    const expected =
      '/StudyDesk/?studydesk-path=' + encodeURIComponent('/deadlines?view=upcoming#top');
    expect(
      notFoundRedirect(html, {
        pathname: '/StudyDesk/deadlines',
        search: '?view=upcoming',
        hash: '#top',
      }),
    ).toBe(expected);
    expect(notFoundRedirect(html, { pathname: '/StudyDesk/', search: '', hash: '' })).toBeNull();
  });

  it('routes unknown paths to the root for custom-domain bases', () => {
    const html = renderNotFoundHtml('/');
    expect(notFoundRedirect(html, { pathname: '/today', search: '?tab=1', hash: '#h' })).toBe(
      '/?studydesk-path=' + encodeURIComponent('/today?tab=1#h'),
    );
  });

  it('normalizes a base path without a trailing slash', () => {
    const html = renderNotFoundHtml('/custom-repo');
    expect(html).toContain('var target = "/custom-repo/";');
  });
});

it('T18 hashes the exact redirect without granting backend access', () => {
  const html = renderNotFoundHtml('/custom/');
  expect(verifyCspHtml(html, { redirect: true })).toEqual([]);
  expect(verifyCspHtml(html.replace('var target', 'let target'), { redirect: true })).not.toEqual(
    [],
  );
  expect(html).not.toContain('supabase.co');
});
it('T19 T20 keeps deployment and canonical paths aligned', () => {
  expect(resolveSiteUrl({ GITHUB_REPOSITORY: 'owner/owner.github.io' })).toBe(
    'https://owner.github.io/',
  );
  expect(resolveSiteUrl({ GITHUB_REPOSITORY: 'owner/repo', VITE_BASE: 'custom' })).toBe(
    'https://owner.github.io/custom/',
  );
  expect(resolveBase({ VITE_SITE_URL: 'https://example.test/preview' })).toBe('/preview/');
  expect(() =>
    resolveSiteUrl({ VITE_BASE: '/repo/', VITE_SITE_URL: 'https://example.test/' }),
  ).toThrow();
});
it('T22 confines redirects to an unambiguous local path', () => {
  for (const base of [
    '//other.test',
    '../escape',
    'https://example.test/',
    '/path?x',
    '/a/./b',
    '/a/%2e%2e',
  ])
    expect(() => resolveBase({ VITE_BASE: base })).toThrow();
  for (const pathname of ['/other/path', '/base//outside.test'])
    expect(
      notFoundRedirect(renderNotFoundHtml('/base/'), { pathname, search: '?token', hash: '#part' }),
    ).toBe('/base/');
});
