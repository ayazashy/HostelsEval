// ============================================================================
// HostelsEval — Server-Verified Authentication & Audit Service
// All credential checks run server-side in Supabase Edge Function (`auth-login`)
// Zero password hashes, ciphertexts, or write secrets shipped in client bundle
// ============================================================================

import {
  BuildingLeaderAuth,
  MaintenanceAuth,
  AdminFeatureFlags,
  LeaderAccount,
  AuditLogEntry,
} from '../types/hostel';
import { supabase, invokeAuthEdgeFunction, AuthAttemptRecord } from './dataConnector';
import {
  VerifiedAdminSession,
  checkIsAdminUnlocked,
  getAdminVaultSession as getSessionVault,
  setVerifiedAdminSession,
  clearAdminSession,
  checkActiveLeaderAuth,
  setVerifiedLeaderSession,
  clearLeaderSession,
  checkActiveMaintenanceAuth,
  setVerifiedMaintenanceSession,
  clearMaintenanceSession,
  isCallerAuthenticated,
} from '../utils/sessionStore';

export type DecryptedAdminVault = VerifiedAdminSession;

// Initial Feature Flags State
const DEFAULT_FEATURE_FLAGS: AdminFeatureFlags = {
  enable3DTwin: true,
  enableLeaderAudits: true,
  enablePhotoCapture: true,
  enableOfficialReports: true,
  officialReportAllowedRoles: ['building_leader', 'viewer'],
  enablePublicView: true,
  requireMaintenanceClosurePhoto: true,
};

const FEATURE_FLAGS_KEY = 'hostels_admin_feature_flags';
const AUDIT_LOGS_KEY = 'hostels_audit_logs';

export interface PrivateCredentialsBundle {
  maintenance?: string;
  cleaning?: string;
  viewer?: string;
  leaders?: Record<string, string>;
}

// Optional gitignored local credentials file (never persisted to localStorage; {} in public builds)
const localCredsModules = import.meta.glob('../config/credentials.local.json', {
  eager: true,
}) as Record<string, { default?: PrivateCredentialsBundle } & PrivateCredentialsBundle>;

let inMemoryAdminImportedCreds: PrivateCredentialsBundle | null = null;

function loadLocalCredentialsBundle(): PrivateCredentialsBundle | null {
  if (inMemoryAdminImportedCreds) return inMemoryAdminImportedCreds;
  const firstMod = Object.values(localCredsModules)[0];
  if (firstMod) {
    return (firstMod.default || firstMod) as PrivateCredentialsBundle;
  }
  return null;
}

export function getAdminVisibleCredentials(): PrivateCredentialsBundle | null {
  if (!checkIsAdminUnlocked()) return null;
  return loadLocalCredentialsBundle();
}

export function saveAdminImportedCredentials(bundle: PrivateCredentialsBundle): void {
  if (!checkIsAdminUnlocked()) return;
  inMemoryAdminImportedCreds = bundle;
}

async function getVerifiedAdminBearer(): Promise<string | null> {
  if (!checkIsAdminUnlocked()) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token || null;
}

export async function fetchAdminCredentialsFromCloud(): Promise<{
  success: boolean;
  credentials?: PrivateCredentialsBundle;
  syncedCount?: number;
  error?: string;
}> {
  const token = await getVerifiedAdminBearer();
  if (!token) return { success: false, error: 'Admin session required' };

  try {
    const { status, data } = await invokeAuthEdgeFunction(
      { action: 'get_admin_credentials' },
      token
    );
    if (status !== 200 || !data.success || !data.credentials) {
      return { success: false, error: data.error || 'Failed to load admin credentials' };
    }
    inMemoryAdminImportedCreds = {
      ...(inMemoryAdminImportedCreds || {}),
      ...data.credentials,
      leaders: {
        ...(inMemoryAdminImportedCreds?.leaders || {}),
        ...(data.credentials.leaders || {}),
      },
    };
    return {
      success: true,
      credentials: inMemoryAdminImportedCreds,
      syncedCount: data.syncedCount || 0,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function syncAdminCredentialsToCloud(bundle: PrivateCredentialsBundle): Promise<{
  success: boolean;
  updated?: number;
  skippedMismatch?: number;
  error?: string;
}> {
  const token = await getVerifiedAdminBearer();
  if (!token) return { success: false, error: 'Admin session required' };

  try {
    const { status, data } = await invokeAuthEdgeFunction(
      { action: 'sync_admin_credentials', bundle },
      token
    );
    if (status !== 200 || !data.success) {
      return { success: false, error: data.error || 'Sync failed' };
    }
    return {
      success: true,
      updated: data.updated || 0,
      skippedMismatch: data.skippedMismatch || 0,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

export async function fetchAuthAttemptsFromCloud(): Promise<AuthAttemptRecord[]> {
  const token = await getVerifiedAdminBearer();
  if (!token) return [];
  try {
    const { status, data } = await invokeAuthEdgeFunction(
      { action: 'get_auth_attempts' },
      token
    );
    if (status === 200 && data.success && Array.isArray(data.attempts)) {
      return data.attempts;
    }
    return [];
  } catch {
    return [];
  }
}

export async function unlockAuthAttemptInCloud(attemptKey: string): Promise<boolean> {
  const token = await getVerifiedAdminBearer();
  if (!token) return false;
  try {
    const { status, data } = await invokeAuthEdgeFunction(
      { action: 'unlock_attempt', attemptKey },
      token
    );
    return status === 200 && data.success;
  } catch {
    return false;
  }
}

// 34 Building Leader Accounts (Display directory only; zero secrets stored)
export const BUILDING_LEADER_ACCOUNTS: LeaderAccount[] = Array.from(
  { length: 34 },
  (_, idx) => {
    const num = idx + 1;
    const bId = `B${num.toString().padStart(2, '0')}`;
    return {
      buildingId: bId,
      buildingNameAr: `مبنى ${num}`,
      leaderName: `رائد ${bId}`,
      accessCode: '••••••••',
      evaluationsSubmitted: 0,
    };
  }
);

// 1. Admin Gateway: Server-Verified Login
export async function unlockAdminWorkspace(passwordInput: string): Promise<{
  success: boolean;
  error?: string;
  vault?: VerifiedAdminSession;
}> {
  if (!passwordInput || !passwordInput.trim()) {
    return { success: false, error: 'يرجى إدخال كلمة مرور المشرف' };
  }

  try {
    const { data } = await invokeAuthEdgeFunction({
      action: 'login',
      mode: 'admin',
      password: passwordInput.trim(),
    });

    if (!data.success || !data.session?.access_token || data.role !== 'admin') {
      return {
        success: false,
        error: data.error || 'كلمة المرور غير صحيحة. الوصول محظور وغير مصرح به.',
      };
    }

    const { error: sessionErr } = await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (sessionErr) {
      return {
        success: false,
        error: 'تعذر تفعيل جلسة الدخول السحابية للمشرف.',
      };
    }

    clearLeaderSession();
    clearMaintenanceSession();
    const adminSession: VerifiedAdminSession = {
      role: 'super_admin',
      username: 'المشرف العام',
      authenticatedAt: new Date().toISOString(),
    };
    setVerifiedAdminSession(adminSession);

    logAuditEvent({
      actorName: 'المشرف العام (Admin)',
      actorRole: 'admin',
      buildingId: 'ALL',
      action: 'admin_unlocked',
      details: 'تم تسجيل دخول المشرف العام عبر بوابة التوثيق السحابية بنجاح',
    });

    return { success: true, vault: adminSession };
  } catch {
    return {
      success: false,
      error: 'تعذر الاتصال بخادم التحقق. يرجى المحاولة مجدداً.',
    };
  }
}

export function isAdminUnlocked(): boolean {
  return checkIsAdminUnlocked();
}

export function getAdminVaultSession(): VerifiedAdminSession | null {
  return getSessionVault();
}

export function lockAdminWorkspace(): void {
  const tokenPromise = supabase.auth.getSession().then(({ data }) => data?.session?.access_token);
  inMemoryAdminImportedCreds = null;
  clearAdminSession();
  clearLeaderSession();
  clearMaintenanceSession();

  try {
    localStorage.removeItem('hostels_active_view');
    localStorage.removeItem('hostels_selected_building_id');
  } catch {}

  tokenPromise
    .then((token) => {
      if (token) {
        invokeAuthEdgeFunction({ action: 'logout' }, token).catch(() => {});
      }
      return supabase.auth.signOut();
    })
    .catch(() => {});
}

// 2. Maintenance / Cleaning / Read-Only Viewer Login (Server-Verified)
export async function loginMaintenanceWithCode(
  enteredCode: string,
  technicianName?: string,
  role: 'maintenance' | 'cleaning' | 'viewer' = 'maintenance'
): Promise<{ success: boolean; error?: string; auth?: MaintenanceAuth }> {
  const cleanEntered = enteredCode.trim();
  if (!cleanEntered) {
    return {
      success: false,
      error: 'يرجى إدخال كود الدخول أولاً.',
    };
  }

  try {
    const { data } = await invokeAuthEdgeFunction({
      action: 'login',
      mode: role,
      code: cleanEntered,
    });

    if (!data.success || !data.session?.access_token || data.role !== role) {
      return {
        success: false,
        error:
          data.error ||
          (role === 'cleaning'
            ? 'كود دخول قسم النظافة ومكافحة الآفات غير صحيح.'
            : role === 'viewer'
            ? 'كود دخول متابعة الأداء والمؤشرات غير صحيح.'
            : 'كود دخول الصيانة غير صحيح.'),
      };
    }

    const { error: sessionErr } = await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (sessionErr) {
      return {
        success: false,
        error: 'تعذر تفعيل جلسة الدخول السحابية.',
      };
    }

    const defaultName =
      role === 'cleaning'
        ? 'فريق النظافة ومكافحة الآفات'
        : role === 'viewer'
        ? 'متابع الأداء والمؤشرات (عرض فقط)'
        : 'فريق الصيانة المكثفة وماكسمو';

    const authData: MaintenanceAuth = {
      technicianName: technicianName?.trim() || defaultName,
      role,
      isAuthenticated: true,
      token: 'jwt_verified',
    };

    clearAdminSession();
    clearLeaderSession();
    setVerifiedMaintenanceSession(authData);

    if (role !== 'viewer') {
      logAuditEvent({
        actorName: authData.technicianName,
        actorRole: 'maintenance',
        buildingId: 'ALL',
        action: 'maintenance_update',
        details:
          role === 'cleaning'
            ? 'دخول حساب الخدمات لبوابة النظافة ومكافحة الآفات'
            : 'دخول حساب الصيانة لبوابة متابعة البلاغات وماكسمو',
      });
    }

    return { success: true, auth: authData };
  } catch {
    return {
      success: false,
      error: 'تعذر الاتصال بخادم التحقق. يرجى المحاولة مجدداً.',
    };
  }
}

export function getActiveMaintenanceAuth(): MaintenanceAuth | null {
  return checkActiveMaintenanceAuth();
}

// 3. Building Leader Authentication (Server-Verified + Building-Scoped JWT)
export async function loginBuildingLeaderWithCode(
  buildingId: string,
  enteredCode: string,
  inspectorName?: string
): Promise<{ success: boolean; error?: string; auth?: BuildingLeaderAuth }> {
  const bId = buildingId.trim().toUpperCase();
  const cleanEntered = enteredCode.trim();
  if (!cleanEntered) {
    return { success: false, error: 'يرجى إدخال كود الدخول أولاً.' };
  }

  const account = BUILDING_LEADER_ACCOUNTS.find(
    (acc) => acc.buildingId.toUpperCase() === bId
  );
  if (!account) {
    return { success: false, error: 'المبنى المحدد غير موجود في السجل' };
  }

  try {
    const { data } = await invokeAuthEdgeFunction({
      action: 'login',
      mode: 'leader',
      buildingId: bId,
      code: cleanEntered,
    });

    if (!data.success || !data.session?.access_token || data.role !== 'leader') {
      return {
        success: false,
        error:
          data.error ||
          `كود الدخول غير صحيح لمبنى ${buildingId}. يرجى التحقق والمحاولة مجدداً.`,
      };
    }

    const { error: sessionErr } = await supabase.auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (sessionErr) {
      return {
        success: false,
        error: 'تعذر تفعيل جلسة رائد المبنى السحابية.',
      };
    }

    const authoritativeBId = (data.buildingId || account.buildingId).toUpperCase();
    const authData: BuildingLeaderAuth = {
      buildingId: authoritativeBId,
      leaderName: inspectorName?.trim() || account.leaderName,
      isAuthenticated: true,
      isImpersonated: false,
    };

    clearAdminSession();
    clearMaintenanceSession();
    setVerifiedLeaderSession(authData);

    logAuditEvent({
      actorName: authData.leaderName,
      actorRole: 'leader',
      buildingId: authData.buildingId,
      action: 'inspection_saved',
      details: `دخول رائد المبنى عبر بوابة التوثيق (${authData.buildingId})`,
    });

    return { success: true, auth: authData };
  } catch {
    return {
      success: false,
      error: 'تعذر الاتصال بخادم التحقق. يرجى المحاولة مجدداً.',
    };
  }
}

// 4. Admin Impersonation (Strictly guarded by verified Admin JWT)
export function impersonateBuildingLeader(buildingId: string): BuildingLeaderAuth {
  if (!checkIsAdminUnlocked()) {
    throw new Error('Unauthorized: Admin session required for leader impersonation.');
  }

  const normalizedBId = buildingId.trim().toUpperCase();
  const account = BUILDING_LEADER_ACCOUNTS.find(
    (acc) => acc.buildingId.toUpperCase() === normalizedBId
  );

  const authData: BuildingLeaderAuth = {
    buildingId: account ? account.buildingId : normalizedBId,
    leaderName: account
      ? `${account.leaderName} (بصلاحية المشرف)`
      : `رائد ${normalizedBId} (بصلاحية المشرف)`,
    isAuthenticated: true,
    isImpersonated: true,
  };

  setVerifiedLeaderSession(authData);

  logAuditEvent({
    actorName: 'المشرف العام (Admin)',
    actorRole: 'impersonated',
    buildingId: authData.buildingId,
    action: 'impersonation_started',
    details: `المشرف استعرض لوحة رائد ${authData.buildingId} لمراجعة البيانات الميدانية`,
  });

  return authData;
}

export function exitImpersonation(): void {
  const current = checkActiveLeaderAuth();
  if (current?.isImpersonated) {
    clearLeaderSession();
  }
}

export function getActiveLeaderAuth(): BuildingLeaderAuth | null {
  return checkActiveLeaderAuth();
}

// 5. Feature Flags Management (Cloud-Synchronized across all devices)
export function getFeatureFlags(): AdminFeatureFlags {
  try {
    const raw = localStorage.getItem(FEATURE_FLAGS_KEY);
    return raw ? { ...DEFAULT_FEATURE_FLAGS, ...JSON.parse(raw) } : DEFAULT_FEATURE_FLAGS;
  } catch {
    return DEFAULT_FEATURE_FLAGS;
  }
}

export function saveFeatureFlags(flags: AdminFeatureFlags, pushToCloud: boolean = true): void {
  try {
    const nowIso = new Date().toISOString();
    localStorage.setItem(FEATURE_FLAGS_KEY, JSON.stringify(flags));
    localStorage.setItem('hostels_feature_flags_updated_at', nowIso);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hostels_feature_flags_updated', { detail: flags }));
    }
    if (pushToCloud && checkIsAdminUnlocked()) {
      import('./firestoreService')
        .then(({ saveFeatureFlagsToCloud }) => saveFeatureFlagsToCloud(flags))
        .catch(() => {});
      logAuditEvent({
        actorName: 'المشرف العام (Admin)',
        actorRole: 'admin',
        buildingId: 'ALL',
        action: 'feature_toggled',
        details: 'تم تحديث إعدادات وميزات النظام',
      });
    }
  } catch (err) {
    console.warn('Failed to save feature flags:', err);
  }
}

// 6. Append-Only Audit Logs System (Protected by PostgreSQL RLS)
export function getAuditLogs(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_LOGS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function logAuditEvent(
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>,
  pushToCloud: boolean = true
): void {
  try {
    const logs = getAuditLogs();
    const newEntry: AuditLogEntry = {
      ...entry,
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    };
    logs.unshift(newEntry);
    const capped = logs.slice(0, 150);
    localStorage.setItem(AUDIT_LOGS_KEY, JSON.stringify(capped));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('hostels_audit_logs_updated', { detail: capped }));
    }
    if (pushToCloud && isCallerAuthenticated()) {
      import('./firestoreService')
        .then(({ appendAuditLogToCloud }) => appendAuditLogToCloud(newEntry))
        .catch(() => {});
    }
  } catch (err) {
    console.warn('Failed to save audit log:', err);
  }
}
