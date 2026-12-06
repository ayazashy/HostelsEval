// ============================================================================
// HostelsEval — Supabase Cloud Clients & Edge Auth Connector
// - publicAnonSupabase: Strictly unauthenticated anon client (zero JWT, zero PII)
// - supabase: Session-authenticated client holding signed Supabase Auth JWT
// ============================================================================

import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL || 'https://lukqxgizskuavcbbcmib.supabase.co';

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

// Strictly unauthenticated read-only anon client (never reads/persists user JWTs)
export const publicAnonSupabase: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }
);

// Primary session-authenticated client (holds cryptographically signed Supabase Auth JWT)
export const supabase: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'hostelseval_supabase_auth',
    },
  }
);

export interface AuthAttemptRecord {
  attempt_key: string;
  failures: number;
  locked_until: string | null;
  last_attempt_at: string;
}

export interface EdgeAuthResponse {
  success: boolean;
  role?: 'admin' | 'leader' | 'maintenance' | 'cleaning' | 'viewer';
  buildingId?: string | null;
  error?: string;
  retryAfterSeconds?: number;
  syncedCount?: number;
  updated?: number;
  skippedMismatch?: number;
  credentials?: {
    maintenance?: string;
    cleaning?: string;
    viewer?: string;
    leaders?: Record<string, string>;
  };
  attempts?: AuthAttemptRecord[];
  session?: {
    access_token: string;
    refresh_token: string;
    expires_at?: number;
    expires_in?: number;
  };
}

export async function invokeAuthEdgeFunction(
  body: Record<string, unknown>,
  bearerToken?: string | null
): Promise<{ status: number; data: EdgeAuthResponse }> {
  const headers: Record<string, string> = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    'Content-Type': 'application/json',
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  let data: EdgeAuthResponse = { success: false, error: 'استجابة غير متوقعة من الخادم' };
  try {
    data = (await res.json()) as EdgeAuthResponse;
  } catch {
    // ignore JSON parse error
  }
  return { status: res.status, data };
}
