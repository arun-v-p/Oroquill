/**
 * Type surface for scripts/verify-csp.mjs so TypeScript tests can import the
 * verifier directly.
 */
export interface VerifyCspOptions {
  supabaseUrl?: string;
  requireSupabase?: boolean;
  redirect?: boolean;
}

export declare function extractPolicy(html: string): string | null;

export declare function verifyCspHtml(html: string, options?: VerifyCspOptions): string[];
