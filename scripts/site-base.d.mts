/**
 * Type surface for scripts/site-base.mjs so TypeScript callers
 * (vite.config.ts, unit tests) can import the helpers type-safely.
 */
export declare function resolveBase(env?: NodeJS.ProcessEnv): string;

export declare function resolveSiteUrl(env?: NodeJS.ProcessEnv): string;

export declare function renderNotFoundHtml(base: string): string;
