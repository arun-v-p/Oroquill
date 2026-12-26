import { isDemo } from '../lib/demo';
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

/** Undefined in preview builds until the project is configured. */
export const supabase =
  !isDemo && url && publishableKey
    ? createClient(url, publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: isOnline,
          detectSessionInUrl: true,
        },
      })
    : null;

export const isSupabaseConfigured = Boolean(supabase);
