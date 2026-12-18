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

  it('preserves the deep-link path, query, and hash inside the derived base', () => {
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
