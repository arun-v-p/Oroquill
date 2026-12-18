/**
 * Type surface for scripts/app-shell-sw.mjs so TypeScript callers
 * (vite.config.ts, unit tests) can import the generator type-safely.
 */
export declare const APP_SHELL_CACHE_PREFIX: string;

export declare const APP_SHELL_PUBLIC_FILES: readonly string[];

export declare function serviceWorkerSource(buildId: string, files: string[]): string;
