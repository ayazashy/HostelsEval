// ============================================================================
// Pure Site Maintenance Gate Logic (Node & Browser Compatible)
// Standardized English numerals YYYY/MM/DD
// ============================================================================

import type {
  BuildingLeaderAuth,
  MaintenanceAuth,
  SiteMaintenanceConfig,
  SiteUserRole,
} from '../types/hostel.ts';

export const ALL_SITE_USER_ROLES: SiteUserRole[] = [
  'admin',
  'building_leader',
  'maintenance',
  'cleaning',
  'viewer',
  'public',
];

export const DEFAULT_SITE_MAINTENANCE_CONFIG: SiteMaintenanceConfig = {
  enabled: false,
  allowedRoles: ['admin'],
  expectedEndDate: '',
  messageAr: '',
};

const VALID_ROLE_SET = new Set<SiteUserRole>(ALL_SITE_USER_ROLES);

export function normalizeSiteMaintenanceConfig(raw: unknown): SiteMaintenanceConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_SITE_MAINTENANCE_CONFIG,
      allowedRoles: [...DEFAULT_SITE_MAINTENANCE_CONFIG.allowedRoles],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawRoles = Array.isArray(obj.allowedRoles) ? obj.allowedRoles : [];
  const roleSet = new Set<SiteUserRole>(['admin']);

  for (const r of rawRoles) {
    if (typeof r === 'string' && VALID_ROLE_SET.has(r as SiteUserRole)) {
      roleSet.add(r as SiteUserRole);
    }
  }

  return {
    enabled: Boolean(obj.enabled),
    allowedRoles: ALL_SITE_USER_ROLES.filter((role) => roleSet.has(role)),
    expectedEndDate: typeof obj.expectedEndDate === 'string' ? obj.expectedEndDate.trim() : '',
    messageAr: typeof obj.messageAr === 'string' ? obj.messageAr.trim() : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
  };
}

export function resolveCurrentUserRole(
  isAdmin: boolean,
  leaderAuth: BuildingLeaderAuth | null,
  maintenanceAuth: MaintenanceAuth | null
): SiteUserRole {
  if (isAdmin) return 'admin';
  if (leaderAuth?.isAuthenticated) return 'building_leader';
  if (maintenanceAuth?.isAuthenticated) {
    if (maintenanceAuth.role === 'cleaning') return 'cleaning';
    if (maintenanceAuth.role === 'viewer') return 'viewer';
    return 'maintenance';
  }
  return 'public';
}

export function isUserAllowedDuringMaintenance(
  config: SiteMaintenanceConfig | null | undefined,
  role: SiteUserRole
): boolean {
  if (!config || !config.enabled) return true;
  if (role === 'admin') return true;
  return Array.isArray(config.allowedRoles) && config.allowedRoles.includes(role);
}

export interface MaintenanceRemainingInfo {
  hasTarget: boolean;
  formattedDate: string;
  remainingDays: number;
  remainingHours: number;
  isOverdue: boolean;
  summaryAr: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function computeMaintenanceRemaining(
  expectedEndDate?: string,
  nowMs: number = Date.now()
): MaintenanceRemainingInfo {
  const trimmed = (expectedEndDate || '').trim();
  if (!trimmed) {
    return {
      hasTarget: false,
      formattedDate: '',
      remainingDays: 0,
      remainingHours: 0,
      isOverdue: false,
      summaryAr: '',
    };
  }

  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let targetMs: number;
  let formattedDate = '';

  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    const targetDate = new Date(year, month - 1, day, 23, 59, 59, 999);
    targetMs = targetDate.getTime();
    formattedDate = `${year}/${pad2(month)}/${pad2(day)}`;
  } else {
    const parsed = new Date(trimmed);
    targetMs = parsed.getTime();
    if (Number.isNaN(targetMs)) {
      return {
        hasTarget: false,
        formattedDate: '',
        remainingDays: 0,
        remainingHours: 0,
        isOverdue: false,
        summaryAr: '',
      };
    }
    const y = parsed.getFullYear();
    const m = pad2(parsed.getMonth() + 1);
    const d = pad2(parsed.getDate());
    const hasExplicitTime = /[T ]\d{2}:\d{2}/.test(trimmed);
    if (hasExplicitTime) {
      const hh = pad2(parsed.getHours());
      const mm = pad2(parsed.getMinutes());
      formattedDate = `${y}/${m}/${d} ${hh}:${mm}`;
    } else {
      formattedDate = `${y}/${m}/${d}`;
    }
  }

  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return {
      hasTarget: true,
      formattedDate,
      remainingDays: 0,
      remainingHours: 0,
      isOverdue: true,
      summaryAr: 'جارٍ استكمال المراجعة النهائية وإعادة التشغيل قريباً',
    };
  }

  if (diffMs < 86_400_000) {
    const remainingHours = Math.max(1, Math.ceil(diffMs / 3_600_000));
    const summaryAr =
      remainingHours === 1
        ? 'متوقع الانتهاء خلال ساعة واحدة'
        : remainingHours === 2
        ? 'متوقع الانتهاء خلال ساعتين'
        : remainingHours <= 10
        ? `متوقع الانتهاء خلال ${remainingHours} ساعات`
        : `متوقع الانتهاء خلال ${remainingHours} ساعة`;

    return {
      hasTarget: true,
      formattedDate,
      remainingDays: 1,
      remainingHours,
      isOverdue: false,
      summaryAr,
    };
  }

  const remainingDays = Math.ceil(diffMs / 86_400_000);
  const summaryAr =
    remainingDays === 1
      ? 'متوقع الانتهاء خلال يوم واحد'
      : remainingDays === 2
      ? 'متوقع الانتهاء خلال يومين'
      : remainingDays <= 10
      ? `متوقع الانتهاء خلال ${remainingDays} أيام`
      : `متوقع الانتهاء خلال ${remainingDays} يوماً`;

  return {
    hasTarget: true,
    formattedDate,
    remainingDays,
    remainingHours: Math.ceil(diffMs / 3_600_000),
    isOverdue: false,
    summaryAr,
  };
}
