import 'jsr:@supabase/supabase-js@2';
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
    },
  });
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeSaltedSha256(salt: string, value: string): Promise<string> {
  const payload = `${salt}:${value.trim().toLowerCase()}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyAdminVault(
  passwordInput: string,
  salt: string,
  ivBase64: string,
  cipherBase64: string,
  tagBase64: string
): Promise<boolean> {
  try {
    const enc = new TextEncoder();
    const saltBytes = enc.encode(salt);
    const ivBytes = base64ToUint8Array(ivBase64);
    const cipherBytes = base64ToUint8Array(cipherBase64);
    const tagBytes = base64ToUint8Array(tagBase64);
    const combined = new Uint8Array(cipherBytes.length + tagBytes.length);
    combined.set(cipherBytes, 0);
    combined.set(tagBytes, cipherBytes.length);

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passwordInput.trim()),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    const derivedKey = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes },
      derivedKey,
      combined
    );
    const vault = JSON.parse(new TextDecoder().decode(decrypted));
    return vault && vault.role === 'super_admin';
  } catch {
    return false;
  }
}

async function requireVerifiedAdminJwt(
  req: Request,
  adminClient: ReturnType<typeof createClient>
): Promise<boolean> {
  const authHeader = req.headers.get('authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return false;
  const { data, error } = await adminClient.auth.getUser(jwt);
  return Boolean(!error && data?.user?.app_metadata?.app_role === 'admin');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse({ success: false, error: 'Server auth configuration incomplete' }, 500);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const anonClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ success: false, error: 'طلب غير صالح' }, 400);
  }

  const action = String(payload.action || 'login');
  if (action === 'health') {
    return jsonResponse({ success: true, status: 'ok' }, 200);
  }

  if (action === 'logout') {
    const authHeader = req.headers.get('authorization') || '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (jwt) {
      await adminClient.auth.admin.signOut(jwt).catch(() => {});
    }
    return jsonResponse({ success: true }, 200);
  }

  // Admin-Only Vault Retrieval (protected by verified server Admin JWT)
  if (action === 'get_admin_credentials') {
    const isAdmin = await requireVerifiedAdminJwt(req, adminClient);
    if (!isAdmin) {
      return jsonResponse({ success: false, error: 'غير مصرح: هذه البيانات للمشرف العام فقط' }, 403);
    }
    const { data, error } = await adminClient.rpc('_internal_get_admin_display_codes');
    if (error) {
      return jsonResponse({ success: false, error: error.message }, 500);
    }
    const leaders: Record<string, string> = {};
    let maintenance: string | undefined;
    let cleaning: string | undefined;
    let viewer: string | undefined;
    let syncedCount = 0;

    for (const row of (data || []) as Array<{
      id: string;
      app_role: string;
      building_id: string | null;
      display_code: string | null;
    }>) {
      if (!row.display_code) continue;
      syncedCount++;
      if (row.app_role === 'maintenance') maintenance = row.display_code;
      else if (row.app_role === 'cleaning') cleaning = row.display_code;
      else if (row.app_role === 'viewer') viewer = row.display_code;
      else if (row.app_role === 'leader' && row.building_id) {
        leaders[row.building_id] = row.display_code;
      }
    }

    return jsonResponse(
      {
        success: true,
        syncedCount,
        credentials: { maintenance, cleaning, viewer, leaders },
      },
      200
    );
  }

  // Admin-Only Credential Vault Sync (verifies every uploaded PIN against stored hash_value)
  if (action === 'sync_admin_credentials') {
    const isAdmin = await requireVerifiedAdminJwt(req, adminClient);
    if (!isAdmin) {
      return jsonResponse({ success: false, error: 'غير مصرح: للمشرف العام فقط' }, 403);
    }

    const bundle = (payload.bundle || {}) as {
      maintenance?: unknown;
      cleaning?: unknown;
      viewer?: unknown;
      leaders?: Record<string, unknown>;
    };

    const entries: Array<{ credId: string; buildingId?: string; rawCode: string }> = [];
    if (typeof bundle.maintenance === 'string' && bundle.maintenance.trim()) {
      entries.push({ credId: 'maintenance', rawCode: bundle.maintenance.trim() });
    }
    if (typeof bundle.cleaning === 'string' && bundle.cleaning.trim()) {
      entries.push({ credId: 'cleaning', rawCode: bundle.cleaning.trim() });
    }
    if (typeof bundle.viewer === 'string' && bundle.viewer.trim()) {
      entries.push({ credId: 'viewer', rawCode: bundle.viewer.trim() });
    }
    if (bundle.leaders && typeof bundle.leaders === 'object') {
      for (const [bKey, codeVal] of Object.entries(bundle.leaders)) {
        const bId = bKey.trim().toUpperCase();
        if (/^B(0[1-9]|[12][0-9]|3[0-4])$/.test(bId) && typeof codeVal === 'string' && codeVal.trim()) {
          entries.push({ credId: `leader:${bId}`, buildingId: bId, rawCode: codeVal.trim() });
        }
      }
    }

    let updated = 0;
    let skippedMismatch = 0;

    for (const item of entries) {
      const { data: credRows } = await adminClient.rpc('_internal_get_auth_credential', {
        p_id: item.credId,
      });
      if (!Array.isArray(credRows) || credRows.length === 0) {
        skippedMismatch++;
        continue;
      }
      const cred = credRows[0];
      const cleanLower = item.rawCode.toLowerCase();
      const candidates = [cleanLower];
      if (item.buildingId) {
        const prefix = `${item.buildingId.toLowerCase()}-`;
        if (!cleanLower.startsWith(prefix)) {
          candidates.push(`${prefix}${cleanLower}`);
        }
      }

      let matched = false;
      for (const cand of candidates) {
        const digest = await computeSaltedSha256(cred.salt, cand);
        if (timingSafeEqualHex(digest, String(cred.hash_value || ''))) {
          matched = true;
          break;
        }
      }

      if (!matched) {
        skippedMismatch++;
        continue;
      }

      const { error: setErr } = await adminClient.rpc('_internal_set_admin_display_code', {
        p_id: item.credId,
        p_display_code: item.rawCode,
      });
      if (!setErr) updated++;
    }

    return jsonResponse({ success: true, updated, skippedMismatch }, 200);
  }

  // Admin-Only Brute-Force Attempts Monitor
  if (action === 'get_auth_attempts') {
    const isAdmin = await requireVerifiedAdminJwt(req, adminClient);
    if (!isAdmin) {
      return jsonResponse({ success: false, error: 'غير مصرح: للمشرف العام فقط' }, 403);
    }
    const { data, error } = await adminClient.rpc('_internal_list_auth_attempts');
    if (error) {
      return jsonResponse({ success: false, error: error.message }, 500);
    }
    return jsonResponse({ success: true, attempts: data || [] }, 200);
  }

  // Admin-Only Unlock Rate-Limited IP/Role
  if (action === 'unlock_attempt') {
    const isAdmin = await requireVerifiedAdminJwt(req, adminClient);
    if (!isAdmin) {
      return jsonResponse({ success: false, error: 'غير مصرح: للمشرف العام فقط' }, 403);
    }
    const attemptKey = String(payload.attemptKey || '').trim();
    if (!attemptKey) {
      return jsonResponse({ success: false, error: 'attemptKey required' }, 400);
    }
    const { error } = await adminClient.rpc('_internal_clear_auth_attempt', {
      p_attempt_key: attemptKey,
    });
    if (error) {
      return jsonResponse({ success: false, error: error.message }, 500);
    }
    return jsonResponse({ success: true }, 200);
  }

  const mode = String(payload.mode || '');
  const buildingIdRaw = String(payload.buildingId || '').trim().toUpperCase();
  const rawSecretInput =
    mode === 'admin' ? String(payload.password || '') : String(payload.code || '');

  if (!rawSecretInput.trim()) {
    return jsonResponse({ success: false, error: 'يرجى إدخال رمز الدخول أولاً' }, 400);
  }

  let credId = '';
  let normalizedBuildingId: string | null = null;
  if (mode === 'admin') {
    credId = 'admin';
  } else if (mode === 'leader') {
    if (!/^B(0[1-9]|[12][0-9]|3[0-4])$/.test(buildingIdRaw)) {
      return jsonResponse({ success: false, error: 'المبنى المحدد غير موجود في السجل' }, 400);
    }
    credId = `leader:${buildingIdRaw}`;
    normalizedBuildingId = buildingIdRaw;
  } else if (mode === 'maintenance' || mode === 'cleaning' || mode === 'viewer') {
    credId = mode;
  } else {
    return jsonResponse({ success: false, error: 'نوع الحساب غير معروف' }, 400);
  }

  const xffParts = (req.headers.get('x-forwarded-for') || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const clientIp =
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    (xffParts.length > 0 ? xffParts[xffParts.length - 1] : 'unknown');
  const attemptKey = `${clientIp}:${credId}`;

  const { data: limitRows, error: limitErr } = await adminClient.rpc(
    '_internal_check_auth_rate_limit',
    { p_attempt_key: attemptKey }
  );
  if (!limitErr && Array.isArray(limitRows) && limitRows[0]?.is_locked) {
    return jsonResponse(
      {
        success: false,
        error: 'تم تجاوز الحد المسموح لمحاولات الدخول. يرجى المحاولة بعد دقائق.',
        retryAfterSeconds: limitRows[0].retry_after_seconds || 300,
      },
      429
    );
  }

  const { data: credRows, error: credErr } = await adminClient.rpc(
    '_internal_get_auth_credential',
    { p_id: credId }
  );
  if (credErr || !Array.isArray(credRows) || credRows.length === 0) {
    return jsonResponse({ success: false, error: 'بيانات التحقق غير متوفرة' }, 404);
  }

  const cred = credRows[0];
  let isValid = false;

  if (cred.credential_type === 'aes_gcm_vault') {
    isValid = await verifyAdminVault(
      rawSecretInput,
      cred.salt,
      cred.vault_iv,
      cred.vault_ciphertext,
      cred.vault_tag
    );
  } else {
    const cleanLower = rawSecretInput.trim().toLowerCase();
    const candidates = [cleanLower];
    if (mode === 'leader' && normalizedBuildingId) {
      const prefix = `${normalizedBuildingId.toLowerCase()}-`;
      if (!cleanLower.startsWith(prefix)) {
        candidates.push(`${prefix}${cleanLower}`);
      }
    }
    for (const candidate of candidates) {
      const digest = await computeSaltedSha256(cred.salt, candidate);
      if (timingSafeEqualHex(digest, String(cred.hash_value || ''))) {
        isValid = true;
        break;
      }
    }
  }

  await adminClient.rpc('_internal_record_auth_result', {
    p_attempt_key: attemptKey,
    p_success: isValid,
  });

  if (!isValid) {
    const errorMsg =
      mode === 'admin'
        ? 'كلمة المرور غير صحيحة. الوصول محظور وغير مصرح به.'
        : mode === 'leader'
        ? `كود الدخول غير صحيح لمبنى ${buildingIdRaw}. يرجى التحقق والمحاولة مجدداً.`
        : mode === 'cleaning'
        ? 'كود دخول قسم النظافة ومكافحة الآفات غير صحيح. يرجى التحقق والمحاولة مجدداً.'
        : mode === 'viewer'
        ? 'كود دخول متابعة الأداء والمؤشرات غير صحيح. يرجى التحقق والمحاولة مجدداً.'
        : 'كود دخول الصيانة غير صحيح. يرجى التحقق والمحاولة مجدداً.';
    return jsonResponse({ success: false, error: errorMsg }, 401);
  }

  const email =
    mode === 'leader' && normalizedBuildingId
      ? `leader-${normalizedBuildingId.toLowerCase()}@internal.hostelseval.local`
      : `${cred.app_role}@internal.hostelseval.local`;

  const desiredAppMeta = {
    app_role: cred.app_role,
    building_id: normalizedBuildingId,
  };

  const { data: linkData, error: linkErr } = await adminClient.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });

  if (linkErr || !linkData?.user || !linkData?.properties?.hashed_token) {
    return jsonResponse(
      { success: false, error: linkErr?.message || 'تعذر إنشاء جلسة التحقق السحابية' },
      500
    );
  }

  const existingMeta = linkData.user.app_metadata || {};
  let tokenHashToVerify = linkData.properties.hashed_token;

  if (
    existingMeta.app_role !== desiredAppMeta.app_role ||
    (existingMeta.building_id || null) !== (desiredAppMeta.building_id || null)
  ) {
    const { error: updErr } = await adminClient.auth.admin.updateUserById(linkData.user.id, {
      app_metadata: desiredAppMeta,
    });
    if (updErr) {
      return jsonResponse({ success: false, error: 'تعذر تحديث صلاحيات الجلسة' }, 500);
    }
    const { data: refreshedLink, error: relinkErr } =
      await adminClient.auth.admin.generateLink({
        type: 'magiclink',
        email,
      });
    if (relinkErr || !refreshedLink?.properties?.hashed_token) {
      return jsonResponse({ success: false, error: 'تعذر إصدار رمز الجلسة المحدّث' }, 500);
    }
    tokenHashToVerify = refreshedLink.properties.hashed_token;
  }

  const { data: sessionData, error: otpErr } = await anonClient.auth.verifyOtp({
    token_hash: tokenHashToVerify,
    type: 'magiclink',
  });

  if (otpErr || !sessionData?.session) {
    return jsonResponse(
      { success: false, error: otpErr?.message || 'تعذر تفعيل جلسة الدخول السحابية' },
      500
    );
  }

  return jsonResponse(
    {
      success: true,
      role: cred.app_role,
      buildingId: normalizedBuildingId,
      session: {
        access_token: sessionData.session.access_token,
        refresh_token: sessionData.session.refresh_token,
        expires_at: sessionData.session.expires_at,
        expires_in: sessionData.session.expires_in,
      },
    },
    200
  );
});
