// ============================================================================
// Server-Verified In-Memory Session Store
// Authorization MUST come ONLY from verified Supabase Auth JWT app_metadata.
// localStorage holds zero privilege claims and zero secrets; tampering with
// localStorage cannot elevate roles or unlock Admin/Leader/Maintenance views.
// ============================================================================

import { ActiveUserRole, BuildingLeaderAuth, MaintenanceAuth } from '../types/hostel';
import { supabase } from '../services/dataConnector';

export interface VerifiedAdminSession {
  role: 'super_admin';
  username: string;
  authenticatedAt: string;
}

const LEADER_DISPLAY_PROFILE_KEY = 'hostels_leader_display_profile';
const MAINT_DISPLAY_PROFILE_KEY = 'hostels_maint_display_profile';

// Authoritative server-verified session state (never bootstrapped from untrusted localStorage claims)
let verifiedAppRole: ActiveUserRole = 'public';
let verifiedBuildingId: string | null = null;
let verifiedAdminSession: VerifiedAdminSession | null = null;
let verifiedLeaderAuth: BuildingLeaderAuth | null = null;
let verifiedMaintenanceAuth: MaintenanceAuth | null = null;
let impersonatedLeaderAuth: BuildingLeaderAuth | null = null;

function readDisplayName(key: string): string | undefined {
  try {
    const val = localStorage.getItem(key);
    return val && val.trim() ? val.trim().slice(0, 100) : undefined;
  } catch {
    return undefined;
  }
}

function writeDisplayName(key: string, value?: string): void {
  try {
    if (value && value.trim()) {
      localStorage.setItem(key, value.trim().slice(0, 100));
    } else {
      localStorage.removeItem(key);
    }
  } catch {}
}

export function resetAllInMemoryAuthState(): void {
  verifiedAppRole = 'public';
  verifiedBuildingId = null;
  verifiedAdminSession = null;
  verifiedLeaderAuth = null;
  verifiedMaintenanceAuth = null;
  impersonatedLeaderAuth = null;
}

/**
 * Verifies the persisted Supabase JWT directly against Supabase Auth (`getUser()`)
 * so that forged/expired/revoked tokens in localStorage NEVER grant access.
 */
export async function hydrateVerifiedAuthSession(): Promise<ActiveUserRole> {
  try {
    const { data: sessionRes } = await supabase.auth.getSession();
    const currentSession = sessionRes?.session;
    if (!currentSession?.access_token) {
      resetAllInMemoryAuthState();
      return 'public';
    }

    const { data: userRes, error: userErr } = await supabase.auth.getUser(
      currentSession.access_token
    );
    const user = userRes?.user;

    if (userErr || !user) {
      await supabase.auth.signOut().catch(() => {});
      resetAllInMemoryAuthState();
      return 'public';
    }

    const appMeta = (user.app_metadata || {}) as Record<string, unknown>;
    const appRole = String(appMeta.app_role || 'public');
    const appBuildingId = appMeta.building_id
      ? String(appMeta.building_id).toUpperCase()
      : null;

    resetAllInMemoryAuthState();

    if (appRole === 'admin') {
      verifiedAppRole = 'admin';
      verifiedAdminSession = {
        role: 'super_admin',
        username: 'المشرف العام',
        authenticatedAt: user.last_sign_in_at || new Date().toISOString(),
      };
      return 'admin';
    }

    if (appRole === 'leader' && appBuildingId && /^B\d{2}$/.test(appBuildingId)) {
      verifiedAppRole = 'leader';
      verifiedBuildingId = appBuildingId;
      verifiedLeaderAuth = {
        buildingId: appBuildingId,
        leaderName: readDisplayName(LEADER_DISPLAY_PROFILE_KEY) || `رائد ${appBuildingId}`,
        isAuthenticated: true,
        isImpersonated: false,
      };
      return 'leader';
    }

    if (appRole === 'maintenance' || appRole === 'cleaning' || appRole === 'viewer') {
      const defaultName =
        appRole === 'cleaning'
          ? 'فريق النظافة ومكافحة الآفات'
          : appRole === 'viewer'
          ? 'متابع الأداء والمؤشرات (عرض فقط)'
          : 'فريق الصيانة المكثفة وماكسمو';
      verifiedAppRole = appRole;
      verifiedMaintenanceAuth = {
        role: appRole,
        technicianName: readDisplayName(MAINT_DISPLAY_PROFILE_KEY) || defaultName,
        isAuthenticated: true,
        token: 'jwt_verified',
      };
      return appRole;
    }

    await supabase.auth.signOut().catch(() => {});
    resetAllInMemoryAuthState();
    return 'public';
  } catch {
    resetAllInMemoryAuthState();
    return 'public';
  }
}

export function checkIsAdminUnlocked(): boolean {
  return verifiedAppRole === 'admin' && verifiedAdminSession !== null;
}

export function getAdminVaultSession(): VerifiedAdminSession | null {
  return checkIsAdminUnlocked() ? verifiedAdminSession : null;
}

export function setVerifiedAdminSession(session: VerifiedAdminSession): void {
  resetAllInMemoryAuthState();
  verifiedAppRole = 'admin';
  verifiedAdminSession = session;
}

export function clearAdminSession(): void {
  if (verifiedAppRole === 'admin') {
    resetAllInMemoryAuthState();
  }
  // Also purge any legacy insecure keys if present in browser storage
  try {
    localStorage.removeItem('hostels_admin_active_session_v2');
    localStorage.removeItem('hostels_admin_credentials_cache');
  } catch {}
}

export function checkActiveLeaderAuth(): BuildingLeaderAuth | null {
  if (verifiedAppRole === 'admin' && impersonatedLeaderAuth) {
    return impersonatedLeaderAuth;
  }
  if (verifiedAppRole === 'leader' && verifiedLeaderAuth?.isAuthenticated) {
    return verifiedLeaderAuth;
  }
  return null;
}

export function setVerifiedLeaderSession(auth: BuildingLeaderAuth): void {
  if (auth.isImpersonated && checkIsAdminUnlocked()) {
    impersonatedLeaderAuth = auth;
    return;
  }
  resetAllInMemoryAuthState();
  verifiedAppRole = 'leader';
  verifiedBuildingId = auth.buildingId.toUpperCase();
  verifiedLeaderAuth = {
    ...auth,
    buildingId: verifiedBuildingId,
    isAuthenticated: true,
  };
  writeDisplayName(LEADER_DISPLAY_PROFILE_KEY, auth.leaderName);
}

export function clearLeaderSession(): void {
  impersonatedLeaderAuth = null;
  if (verifiedAppRole === 'leader') {
    resetAllInMemoryAuthState();
  }
  try {
    localStorage.removeItem('hostels_leader_active_auth_v2');
    localStorage.removeItem(LEADER_DISPLAY_PROFILE_KEY);
  } catch {}
}

export function checkActiveMaintenanceAuth(): MaintenanceAuth | null {
  if (
    (verifiedAppRole === 'maintenance' ||
      verifiedAppRole === 'cleaning' ||
      verifiedAppRole === 'viewer') &&
    verifiedMaintenanceAuth?.isAuthenticated
  ) {
    return verifiedMaintenanceAuth;
  }
  return null;
}

export function setVerifiedMaintenanceSession(auth: MaintenanceAuth): void {
  resetAllInMemoryAuthState();
  const resolvedRole: 'maintenance' | 'cleaning' | 'viewer' = auth.role || 'maintenance';
  verifiedAppRole = resolvedRole;
  verifiedMaintenanceAuth = { ...auth, role: resolvedRole, isAuthenticated: true };
  writeDisplayName(MAINT_DISPLAY_PROFILE_KEY, auth.technicianName);
}

export function clearMaintenanceSession(): void {
  if (
    verifiedAppRole === 'maintenance' ||
    verifiedAppRole === 'cleaning' ||
    verifiedAppRole === 'viewer'
  ) {
    resetAllInMemoryAuthState();
  }
  try {
    localStorage.removeItem('hostels_maintenance_active_auth_v2');
    localStorage.removeItem(MAINT_DISPLAY_PROFILE_KEY);
  } catch {}
}

export function getActiveCallerRole(): ActiveUserRole {
  return verifiedAppRole;
}

export function getVerifiedBuildingId(): string | null {
  return verifiedBuildingId;
}

export function isCallerAuthenticated(): boolean {
  return (
    verifiedAppRole === 'admin' ||
    verifiedAppRole === 'leader' ||
    verifiedAppRole === 'maintenance' ||
    verifiedAppRole === 'cleaning'
  );
}

export const LEADER_AUTO_DOWNLOAD_IMAGES_KEY = 'hostels_leader_auto_download_images';

export function getLeaderAutoDownloadImages(): boolean {
  try {
    return localStorage.getItem(LEADER_AUTO_DOWNLOAD_IMAGES_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setLeaderAutoDownloadImages(enabled: boolean): void {
  try {
    localStorage.setItem(LEADER_AUTO_DOWNLOAD_IMAGES_KEY, enabled ? 'true' : 'false');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hostels_auto_download_images_changed', { detail: enabled })
      );
    }
  } catch {
    // ignore storage errors
  }
}
