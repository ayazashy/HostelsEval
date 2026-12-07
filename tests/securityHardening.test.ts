import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sanitizeCsvCell,
  sanitizeSafeHttpUrl,
  sanitizeSafeMediaDataUrl,
} from '../src/utils/urlSanitizer.ts';

const SUPABASE_URL = 'https://lukqxgizskuavcbbcmib.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

test('URL and media data URI sanitizers neutralize XSS payloads', () => {
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(document.cookie)'), undefined);
  assert.equal(sanitizeSafeHttpUrl('vbscript:msgbox(1)'), undefined);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>alert(1)</script>'), undefined);
  assert.equal(sanitizeSafeHttpUrl('file:///etc/passwd'), undefined);
  assert.equal(
    sanitizeSafeHttpUrl('https://maximo.ksu.edu.sa/maximo/ui/?event=loadapp'),
    'https://maximo.ksu.edu.sa/maximo/ui/?event=loadapp'
  );

  assert.equal(
    sanitizeSafeMediaDataUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'),
    undefined
  );
  assert.equal(
    sanitizeSafeMediaDataUrl('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='),
    undefined
  );
  assert.equal(sanitizeSafeMediaDataUrl('javascript:alert(1)'), undefined);
  assert.ok(
    sanitizeSafeMediaDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==')?.startsWith(
      'data:image/jpeg;base64,'
    )
  );
  assert.ok(
    sanitizeSafeMediaDataUrl('data:application/pdf;base64,JVBERi0xLjQ=')?.startsWith(
      'data:application/pdf;base64,'
    )
  );
});

test('sanitizeCsvCell prevents CSV formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(sanitizeCsvCell('+1+1'), '"\'+1+1"');
  assert.equal(sanitizeCsvCell('-2+3'), '"\'-2+3"');
  assert.equal(sanitizeCsvCell('@SUM(A1:A2)'), '"\'@SUM(A1:A2)"');
  assert.equal(sanitizeCsvCell('Normal text "quoted"'), '"Normal text ""quoted"""');
});

test('Frontend bundle contains zero secret gates, password hashes, or AES vaults', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  assert.equal(fs.existsSync(path.join(srcRoot, 'utils', 'securityGate.ts')), false);
  assert.equal(fs.existsSync(path.join(srcRoot, 'config', 'authHashes.ts')), false);
  assert.equal(fs.existsSync(path.join(srcRoot, 'utils', 'cryptoVault.ts')), false);

  const stack = [srcRoot];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        assert.equal(
          content.includes('x-hostels-secret'),
          false,
          `Legacy static write header reference found in ${fullPath}`
        );
        assert.equal(
          content.includes('GATE_PAYLOAD_BYTES'),
          false,
          `Legacy obfuscated secret bytes found in ${fullPath}`
        );
      }
    }
  }
});

test('Pentest: Legacy x-hostels-secret header, forged unsigned admin JWT, and anon writes are rejected by Postgres', async () => {
  // 1. Forged unsigned HS256 admin JWT claiming super admin role
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({
      role: 'authenticated',
      app_metadata: { app_role: 'admin', building_id: null },
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString('base64url');
  const forgedJwt = `${headerB64}.${payloadB64}.forged_invalid_signature`;

  const forgedRes = await fetch(`${SUPABASE_URL}/rest/v1/system_config`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${forgedJwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key: 'hacked', value: { pwned: true } }),
  });
  assert.ok(
    forgedRes.status === 401 || forgedRes.status === 403,
    `Expected forged JWT rejection (401/403), got ${forgedRes.status}`
  );

  // 2. Old x-hostels-secret camouflage attempt
  const legacyRes = await fetch(`${SUPABASE_URL}/rest/v1/evaluations`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'x-hostels-secret': 'spoofed-legacy-header',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id: 'B01-W1-F1-BTH-SHW-99',
      building_id: 'B01',
      wing_id: 1,
      floor: 1,
      category_code: 'BTH',
      fixture_type_code: 'SHW',
      fixture_index: 99,
      status: 'broken',
      defects: [],
      rating: 1,
      has_photo: false,
      media_count: 0,
      history: [],
      is_deleted: false,
    }),
  });
  assert.ok(
    legacyRes.status === 401 || legacyRes.status === 403,
    `Expected 401/403 on legacy x-hostels-secret write, got ${legacyRes.status}`
  );

  // 3. Anonymous DELETE probes across tables
  const deleteTargets: Array<[string, string]> = [
    ['evaluations', 'id=neq.nonexistent'],
    ['facility_media', 'fixture_id=neq.nonexistent'],
    ['system_config', 'key=neq.nonexistent'],
    ['audit_logs', 'id=neq.nonexistent'],
    ['platform_feedback', 'id=neq.nonexistent'],
  ];
  for (const [table, filter] of deleteTargets) {
    const delRes = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${filter}`, {
      method: 'DELETE',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
    });
    assert.ok(
      delRes.status === 401 || delRes.status === 403,
      `Expected DELETE blocked on ${table}, got ${delRes.status}`
    );
  }
});

test('Pentest: Anonymous column isolation blocks PII, media scraping, and audit logs', async () => {
  // select=* on evaluations MUST fail because anon lacks privilege on notes, inspector_name, history, maintenance_ticket
  const starRes = await fetch(`${SUPABASE_URL}/rest/v1/evaluations?select=*`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
  });
  assert.ok(
    starRes.status === 401 || starRes.status === 403,
    `Expected evaluations select=* blocked for anon, got ${starRes.status}`
  );

  // Explicit sensitive columns MUST fail
  for (const col of ['notes', 'inspector_name', 'inspector_id', 'history', 'maintenance_ticket']) {
    const colRes = await fetch(`${SUPABASE_URL}/rest/v1/evaluations?select=${col}`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
    });
    assert.ok(
      colRes.status === 401 || colRes.status === 403,
      `Expected column '${col}' blocked for anon, got ${colRes.status}`
    );
  }

  // facility_media, audit_logs, and platform_feedback MUST block anon completely
  for (const tbl of ['facility_media', 'audit_logs', 'platform_feedback']) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${tbl}?select=*`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
    });
    assert.ok(
      res.status === 401 || res.status === 403,
      `Expected ${tbl} blocked for anon, got ${res.status}`
    );
  }
});

test('Pentest: Edge Function auth-login rejects invalid/camouflaged role login requests', async () => {
  const invalidLeaderBld = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
    method: 'POST',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', mode: 'leader', buildingId: 'B99', code: '0000' }),
  });
  assert.equal(invalidLeaderBld.status, 400);

  const wrongMaintPin = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
    method: 'POST',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', mode: 'maintenance', code: 'fake_pin_999' }),
  });
  assert.equal(wrongMaintPin.status, 401);

  const unknownRole = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
    method: 'POST',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', mode: 'service_role', code: 'anything' }),
  });
  assert.equal(unknownRole.status, 400);

  // Admin-only vault/lockout actions MUST reject unauthenticated or forged-JWT callers with 403
  for (const adminAction of [
    'get_admin_credentials',
    'sync_admin_credentials',
    'get_auth_attempts',
    'unlock_attempt',
  ]) {
    const resNoAuth = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
      method: 'POST',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: adminAction, attemptKey: '*', bundle: {} }),
    });
    assert.equal(
      resNoAuth.status,
      403,
      `Expected HTTP 403 for unauthenticated ${adminAction}, got ${resNoAuth.status}`
    );
  }
});
