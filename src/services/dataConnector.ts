// ============================================================================
// HostelsEval — Supabase Cloud Client & Write-Gate Header Connector
// Replaces Firebase/Firestore to eliminate daily free-tier read/write limits
// ============================================================================

import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://lukqxgizskuavcbbcmib.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

const NO_PERSIST_AUTH_OPTIONS = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

// Public read-only + Realtime client (never stores browser auth sessions)
export const supabase: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: NO_PERSIST_AUTH_OPTIONS,
  }
);

const authorizedClientCache = new Map<string, SupabaseClient>();

/**
 * Returns a Supabase client carrying `x-hostels-secret` for authenticated write operations
 * (Leaders, Maintenance, Cleaning, Super Admin). Public/viewer callers receive the standard
 * read-only client which PostgreSQL RLS strictly restricts to SELECT.
 */
export function getAuthorizedSupabaseClient(secretCode?: string | null): SupabaseClient {
  if (!secretCode) return supabase;
  const cached = authorizedClientCache.get(secretCode);
  if (cached) return cached;

  const authed = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: NO_PERSIST_AUTH_OPTIONS,
    global: {
      headers: {
        'x-hostels-secret': secretCode,
      },
    },
  });
  authorizedClientCache.set(secretCode, authed);
  return authed;
}
