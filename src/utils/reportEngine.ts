// ============================================================================
// HostelsEval — Comprehensive Customizable Report Analytics Engine
// Pure deterministic analytics, date-window filtering, SLA turnaround,
// department/defect attribution, zero-truncation data sets & CSV/HTML export.
// ============================================================================

import type {
  AdminFeatureFlags,
  BuildingInfo,
  BuildingStructure,
  FacilityCategoryConfig,
  FacilityMediaVaultDoc,
  FixtureEvaluation,
  FixtureStatus,
  MaintenanceTicketStatus,
  ReportAllowedRole,
  ServiceDepartment,
  SiteUserRole,
} from '../types/hostel.ts';
import {
  DEFECT_TAGS,
  SERVICE_DEPARTMENTS,
  getZoneNameAr,
  resolveEvaluationDepartment,
  resolveFixtureDisplayName,
} from '../config/facilityTemplates.ts';
import {
  getActiveZonesForFloor,
  resolveFacilityTemplatesForLocation,
} from './facilityResolver.ts';
import { calculateWingHealth } from './healthScore.ts';
import { sanitizeCsvCell, sanitizeSafeMediaDataUrl } from './urlSanitizer.ts';

export type ReportPeriodPreset =
  | 'today'
  | 'last_7_days'
  | 'last_14_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'semester'
  | 'all'
  | 'custom';

export type ReportPhotoMode = 'none' | 'defects_only' | 'all_before_after';

export type ReportPresetId =
  | 'executive'
  | 'full_operational'
  | 'maintenance_sla'
  | 'photo_evidence'
  | 'custom';

export type ReportSortOrder = 'severity' | 'building' | 'oldest_open' | 'newest';

export interface ReportSectionsConfig {
  coverAndHeader: boolean;
  executiveKpis: boolean;
  buildingsPerformance: boolean;
  defectsAnalytics: boolean;
  maintenanceSla: boolean;
  leadersPerformance: boolean;
  fullDetailsTable: boolean;
  photographicEvidence: boolean;
  fieldNotesLog: boolean;
  recommendationsAndSignoff: boolean;
}

export interface ReportConfig {
  presetId: ReportPresetId;
  customTitle: string;
  periodPreset: ReportPeriodPreset;
  customStartDate: string; // YYYY-MM-DD
  customEndDate: string; // YYYY-MM-DD
  comparePreviousPeriod: boolean;
  buildingIds: string[]; // empty = all visible buildings
  departments: ServiceDepartment[]; // empty = all departments
  statuses: FixtureStatus[]; // empty = all statuses
  ticketStatuses: Array<MaintenanceTicketStatus | 'no_ticket'>; // empty = all
  fixtureTypeCodes: string[]; // empty = all
  sortBy: ReportSortOrder;
  slaOverdueDays: number;
  photoMode: ReportPhotoMode;
  photoColumns: 2 | 3;
  printOrientation: 'portrait' | 'landscape';
  hideInspectorNames: boolean;
  customAdminNotes: string;
  sections: ReportSectionsConfig;
}

export interface ResolvedDateWindow {
  preset: ReportPeriodPreset;
  startMs: number | null;
  endMs: number | null;
  prevStartMs: number | null;
  prevEndMs: number | null;
  labelAr: string;
  rangeText: string;
}

export interface PeriodKpiSummary {
  totalMatchedFixtures: number;
  operationalCount: number;
  needsMaintenanceCount: number;
  brokenCount: number;
  activeIssuesCount: number;
  overallHealthScore: number | null;
  totalRequiredCampusFacilities: number;
  totalScannedFacilities: number;
  scanCoveragePct: number;
  periodInspectionsCount: number;
  periodNewIssuesCount: number;
  periodMaximoRegisteredCount: number;
  periodMaintenanceClosedCount: number;
  periodLeaderVerifiedCount: number;
  periodReopenedCount: number;
  closureRatePct: number;
  pendingLeaderApprovalCount: number;
  previousDelta?: {
    inspectionsDelta: number;
    newIssuesDelta: number;
    closedDelta: number;
    verifiedDelta: number;
  };
}

export interface BuildingReportRow {
  buildingId: string;
  number: number;
  nameAr: string;
  leaderName: string;
  requiredFacilities: number;
  scannedFacilities: number;
  scanPct: number;
  healthScore: number | null;
  activeIssues: number;
  brokenCount: number;
  needsMaintenanceCount: number;
  periodInspections: number;
  periodClosed: number;
  pendingApproval: number;
  overdueCount: number;
  lastActivityIso: string | null;
}

export interface DepartmentBreakdownRow {
  department: ServiceDepartment;
  nameAr: string;
  totalCount: number;
  brokenCount: number;
  needsMaintenanceCount: number;
  openTicketsCount: number;
  closedCount: number;
  sharePct: number;
}

export interface FixtureTypeBreakdownRow {
  code: string;
  nameAr: string;
  totalCount: number;
  activeIssuesCount: number;
  brokenCount: number;
  sharePct: number;
}

export interface DefectFrequencyRow {
  defectId: string;
  labelAr: string;
  departmentAr: string;
  count: number;
  sharePct: number;
}

export interface MaintenanceSlaSummary {
  ticketCounts: Record<MaintenanceTicketStatus | 'no_ticket', number>;
  avgTimeToMaximoHours: number | null;
  avgTimeToClosureHours: number | null;
  avgTimeToVerifyHours: number | null;
  avgServiceRating: number | null;
  ratedTicketsCount: number;
  reopenedTicketsCount: number;
  totalReopenEvents: number;
  overdueThresholdDays: number;
  overdueItems: ReportDetailItem[];
}

export interface LeaderReportRow {
  buildingId: string;
  buildingNameAr: string;
  leaderName: string;
  scanPct: number;
  scannedFacilities: number;
  requiredFacilities: number;
  periodInspections: number;
  periodVerifiedClosures: number;
  pendingApprovalCount: number;
  photoDocumentationPct: number;
}

export interface ReportDetailItem {
  id: string;
  buildingId: string;
  buildingNameAr: string;
  wingId: number;
  zoneNameAr: string;
  floor: number;
  fixtureNameAr: string;
  fixtureTypeCode: string;
  fixtureIndex: number;
  status: FixtureStatus;
  statusLabelAr: string;
  defectIds: string[];
  defectLabelsAr: string[];
  department: ServiceDepartment;
  departmentNameAr: string;
  ticketStatus: MaintenanceTicketStatus | 'no_ticket';
  ticketStatusLabelAr: string;
  maximoNumber?: string;
  registeredAt?: string;
  closedAt?: string;
  verifiedAt?: string;
  updatedAt: string;
  ageDays: number;
  inspectorName?: string;
  closedBy?: string;
  notes?: string;
  closureNotes?: string;
  rejectionReason?: string;
  serviceRating?: number;
  hasAnyPhoto: boolean;
  evaluation: FixtureEvaluation;
}

export interface FieldNoteLogRow {
  fixtureId: string;
  buildingId: string;
  locationAr: string;
  fixtureNameAr: string;
  timestamp: string;
  actorName: string;
  kindAr: string;
  text: string;
}

export interface ComprehensiveReportData {
  generatedAtIso: string;
  referenceCode: string;
  window: ResolvedDateWindow;
  scopedBuildingIds: string[];
  kpis: PeriodKpiSummary;
  buildingRows: BuildingReportRow[];
  departmentBreakdown: DepartmentBreakdownRow[];
  fixtureTypeBreakdown: FixtureTypeBreakdownRow[];
  topDefects: DefectFrequencyRow[];
  slaSummary: MaintenanceSlaSummary;
  leaderRows: LeaderReportRow[];
  detailItems: ReportDetailItem[];
  photoEvidenceItems: ReportDetailItem[];
  fieldNotes: FieldNoteLogRow[];
  recommendations: string[];
}

export const DEFAULT_REPORT_ALLOWED_ROLES: ReportAllowedRole[] = [
  'building_leader',
  'viewer',
];

/**
 * Authoritative access check for Official Reports:
 * - Super Admin ALWAYS has access, even when `enableOfficialReports` is disabled for other roles.
 * - Non-admin roles require `enableOfficialReports === true` AND inclusion in `officialReportAllowedRoles`.
 */
export function canRoleOpenOfficialReports(
  featureFlags: Pick<AdminFeatureFlags, 'enableOfficialReports' | 'officialReportAllowedRoles'>,
  role: SiteUserRole
): boolean {
  if (role === 'admin') return true;
  if (!featureFlags.enableOfficialReports) return false;
  if (role === 'public') return false;
  const allowed = Array.isArray(featureFlags.officialReportAllowedRoles)
    ? featureFlags.officialReportAllowedRoles
    : DEFAULT_REPORT_ALLOWED_ROLES;
  return allowed.includes(role as ReportAllowedRole);
}

export const REPORT_PRESETS: Record<
  Exclude<ReportPresetId, 'custom'>,
  {
    nameAr: string;
    descAr: string;
    photoMode: ReportPhotoMode;
    sections: ReportSectionsConfig;
  }
> = {
  executive: {
    nameAr: 'تقرير تنفيذي سريع (موصى به)',
    descAr: 'ملخص الأرقام والمؤشرات وأداء المباني والأعطال المتكررة والتوصيات — خفيف وسريع',
    photoMode: 'none',
    sections: {
      coverAndHeader: true,
      executiveKpis: true,
      buildingsPerformance: true,
      defectsAnalytics: true,
      maintenanceSla: false,
      leadersPerformance: false,
      fullDetailsTable: false,
      photographicEvidence: false,
      fieldNotesLog: false,
      recommendationsAndSignoff: true,
    },
  },
  full_operational: {
    nameAr: 'تقرير تشغيلي شامل (كامل بدون اختصار)',
    descAr: 'جميع المباني، كافة المرافق والأعطال، مؤشرات الصيانة والرواد، مع كامل التوثيق المصور',
    photoMode: 'all_before_after',
    sections: {
      coverAndHeader: true,
      executiveKpis: true,
      buildingsPerformance: true,
      defectsAnalytics: true,
      maintenanceSla: true,
      leadersPerformance: true,
      fullDetailsTable: true,
      photographicEvidence: true,
      fieldNotesLog: true,
      recommendationsAndSignoff: true,
    },
  },
  maintenance_sla: {
    nameAr: 'تقرير الصيانة وماكسمو (SLA)',
    descAr: 'تحليل أقسام الصيانة وأرقام ماكسمو ومتوسط زمن الإغلاق والمتأخرات مع التفاصيل',
    photoMode: 'defects_only',
    sections: {
      coverAndHeader: true,
      executiveKpis: true,
      buildingsPerformance: true,
      defectsAnalytics: true,
      maintenanceSla: true,
      leadersPerformance: false,
      fullDetailsTable: true,
      photographicEvidence: false,
      fieldNotesLog: true,
      recommendationsAndSignoff: true,
    },
  },
  photo_evidence: {
    nameAr: 'تقرير التوثيق المصور الكامل',
    descAr: 'سرد شامل لجميع المرافق المصورة (قبل وبعد الإصلاح) بدون أي عينة أو اقتطاع',
    photoMode: 'all_before_after',
    sections: {
      coverAndHeader: true,
      executiveKpis: true,
      buildingsPerformance: false,
      defectsAnalytics: false,
      maintenanceSla: false,
      leadersPerformance: false,
      fullDetailsTable: false,
      photographicEvidence: true,
      fieldNotesLog: false,
      recommendationsAndSignoff: true,
    },
  },
};

export function createDefaultReportConfig(scopedBuildingId?: string): ReportConfig {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const sevenAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const startStr = `${sevenAgo.getFullYear()}-${String(sevenAgo.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(sevenAgo.getDate()).padStart(2, '0')}`;
  const endStr = `${yyyy}-${mm}-${dd}`;

  return {
    presetId: 'executive',
    customTitle: scopedBuildingId
      ? `التقرير التنفيذي لمرافق مبنى ${scopedBuildingId}`
      : 'التقرير التنفيذي لأداء ومتابعة صيانة مرافق الإسكان الطلابي',
    periodPreset: 'last_7_days',
    customStartDate: startStr,
    customEndDate: endStr,
    comparePreviousPeriod: false,
    buildingIds: scopedBuildingId ? [scopedBuildingId.toUpperCase()] : [],
    departments: [],
    statuses: ['broken', 'needs_maintenance'],
    ticketStatuses: [],
    fixtureTypeCodes: [],
    sortBy: 'severity',
    slaOverdueDays: 3,
    photoMode: 'none',
    photoColumns: 2,
    printOrientation: 'portrait',
    hideInspectorNames: false,
    customAdminNotes: '',
    sections: { ...REPORT_PRESETS.executive.sections },
  };
}

export function formatEnDate(input?: string | number | Date | null): string {
  if (!input && input !== 0) return '-';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '-';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

export function formatEnDateTime(input?: string | number | Date | null): string {
  if (!input && input !== 0) return '-';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '-';
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${formatEnDate(d)} ${hh}:${mi}`;
}

export function resolveDateWindow(
  preset: ReportPeriodPreset,
  customStartDate?: string,
  customEndDate?: string,
  nowDate: Date = new Date()
): ResolvedDateWindow {
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const endOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();

  const todayEnd = endOfDay(nowDate);
  const todayStart = startOfDay(nowDate);

  if (preset === 'all') {
    return {
      preset,
      startMs: null,
      endMs: null,
      prevStartMs: null,
      prevEndMs: null,
      labelAr: 'جميع السجلات المسجلة',
      rangeText: `حتى ${formatEnDate(nowDate)}`,
    };
  }

  let startMs: number;
  let endMs: number = todayEnd;
  let labelAr = '';

  if (preset === 'today') {
    startMs = todayStart;
    labelAr = 'اليوم';
  } else if (preset === 'last_7_days') {
    startMs = todayStart - 6 * 24 * 60 * 60 * 1000;
    labelAr = 'آخر 7 أيام';
  } else if (preset === 'last_14_days') {
    startMs = todayStart - 13 * 24 * 60 * 60 * 1000;
    labelAr = 'آخر 14 يوماً';
  } else if (preset === 'last_30_days') {
    startMs = todayStart - 29 * 24 * 60 * 60 * 1000;
    labelAr = 'آخر 30 يوماً';
  } else if (preset === 'this_month') {
    startMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 0, 0, 0).getTime();
    labelAr = 'الشهر الحالي';
  } else if (preset === 'last_month') {
    const prevStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1, 0, 0, 0, 0);
    const prevEnd = new Date(nowDate.getFullYear(), nowDate.getMonth(), 0, 23, 59, 59, 999);
    startMs = prevStart.getTime();
    endMs = prevEnd.getTime();
    labelAr = 'الشهر الماضي';
  } else if (preset === 'semester') {
    startMs = todayStart - 119 * 24 * 60 * 60 * 1000;
    labelAr = 'الفصل الدراسي (120 يوماً)';
  } else {
    // custom
    const parsedStart = customStartDate ? new Date(`${customStartDate}T00:00:00`) : null;
    const parsedEnd = customEndDate ? new Date(`${customEndDate}T23:59:59.999`) : null;
    startMs =
      parsedStart && !Number.isNaN(parsedStart.getTime())
        ? parsedStart.getTime()
        : todayStart - 29 * 24 * 60 * 60 * 1000;
    endMs =
      parsedEnd && !Number.isNaN(parsedEnd.getTime())
        ? parsedEnd.getTime()
        : todayEnd;
    if (endMs < startMs) {
      const tmp = startMs;
      startMs = endMs;
      endMs = tmp;
    }
    labelAr = 'فترة مخصصة';
  }

  const durationMs = Math.max(24 * 60 * 60 * 1000, endMs - startMs + 1);
  const prevEndMs = startMs - 1;
  const prevStartMs = prevEndMs - durationMs + 1;

  return {
    preset,
    startMs,
    endMs,
    prevStartMs,
    prevEndMs,
    labelAr,
    rangeText: `${formatEnDate(startMs)} - ${formatEnDate(endMs)}`,
  };
}

function isInMsWindow(
  iso: string | undefined | null,
  startMs: number | null,
  endMs: number | null
): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  if (startMs !== null && ts < startMs) return false;
  if (endMs !== null && ts > endMs) return false;
  return true;
}

function getAllEvaluationTimestamps(ev: FixtureEvaluation): string[] {
  const list: string[] = [];
  if (ev.updatedAt) list.push(ev.updatedAt);
  if (ev.maintenanceTicket?.registeredAt) list.push(ev.maintenanceTicket.registeredAt);
  if (ev.maintenanceTicket?.closedAt) list.push(ev.maintenanceTicket.closedAt);
  if (ev.maintenanceTicket?.verifiedAt) list.push(ev.maintenanceTicket.verifiedAt);
  if (ev.maintenanceTicket?.reopenedAt) list.push(ev.maintenanceTicket.reopenedAt);
  if (Array.isArray(ev.history)) {
    for (const h of ev.history) {
      if (h?.timestamp) list.push(h.timestamp);
    }
  }
  return list;
}

const DEFECT_LABEL_MAP = new Map<string, { ar: string; dept?: ServiceDepartment }>(
  DEFECT_TAGS.map((t) => [t.id, { ar: t.labelAr, dept: t.department }])
);

export function resolveDefectArabicLabel(defectId: string): string {
  return DEFECT_LABEL_MAP.get(defectId)?.ar || defectId;
}

export function getStatusLabelAr(status: FixtureStatus): string {
  if (status === 'broken') return 'معطل / خارج الخدمة';
  if (status === 'needs_maintenance') return 'يحتاج صيانة';
  return 'سليم / يعمل';
}

export function getTicketStatusLabelAr(
  status: MaintenanceTicketStatus | 'no_ticket'
): string {
  switch (status) {
    case 'open':
      return 'بانتظار ماكسمو';
    case 'in_progress':
      return 'جاري التنفيذ (ماكسمو)';
    case 'pending_evaluation':
      return 'مغلق - بانتظار تأكيد الرائد';
    case 'reopened':
      return 'معاد الفتح / مرفوض';
    case 'verified_closed':
      return 'مغلق ومؤكد';
    default:
      return 'بدون تذكرة';
  }
}

export function computeRequiredFacilitiesForBuilding(
  building: BuildingInfo,
  structure: BuildingStructure | undefined,
  categories: FacilityCategoryConfig[]
): number {
  const floorsCount = structure?.floorsCount || building.floorsCount || 5;
  let total = 0;
  for (let f = 1; f <= floorsCount; f++) {
    const zones = getActiveZonesForFloor(structure, f);
    for (const z of zones) {
      for (const cat of categories) {
        const tmpls = resolveFacilityTemplatesForLocation({
          category: cat,
          floor: f,
          wingId: z,
          structure,
        });
        for (const t of tmpls) {
          total += t.count || 0;
        }
      }
    }
  }
  return total;
}

function getTicketStatusKey(ev: FixtureEvaluation): MaintenanceTicketStatus | 'no_ticket' {
  if (ev.maintenanceTicket?.status) return ev.maintenanceTicket.status;
  return 'no_ticket';
}

function isEvaluationOpenBacklog(ev: FixtureEvaluation): boolean {
  const ts = ev.maintenanceTicket?.status;
  return (
    ev.status !== 'operational' &&
    ts !== 'pending_evaluation' &&
    ts !== 'verified_closed'
  );
}

function countWindowActivity(
  evaluations: FixtureEvaluation[],
  startMs: number | null,
  endMs: number | null
) {
  let inspections = 0;
  let newIssues = 0;
  let maximoRegistered = 0;
  let maintenanceClosed = 0;
  let leaderVerified = 0;
  let reopened = 0;

  for (const ev of evaluations) {
    const hist = Array.isArray(ev.history) ? ev.history : [];
    const inspectionEvents = hist.filter(
      (h) => h.action === 'inspection' && isInMsWindow(h.timestamp, startMs, endMs)
    );
    if (inspectionEvents.length > 0) {
      inspections += inspectionEvents.length;
      for (const h of inspectionEvents) {
        if (h.status !== 'operational') newIssues += 1;
      }
    } else if (isInMsWindow(ev.updatedAt, startMs, endMs)) {
      inspections += 1;
      if (ev.status !== 'operational') newIssues += 1;
    }

    const t = ev.maintenanceTicket;
    if (t?.registeredAt && isInMsWindow(t.registeredAt, startMs, endMs)) {
      maximoRegistered += 1;
    }
    if (t?.closedAt && isInMsWindow(t.closedAt, startMs, endMs)) {
      maintenanceClosed += 1;
    }
    if (t?.verifiedAt && isInMsWindow(t.verifiedAt, startMs, endMs)) {
      leaderVerified += 1;
    }

    const reopenHist = hist.filter(
      (h) =>
        h.action === 'leader_rejected_reopened' && isInMsWindow(h.timestamp, startMs, endMs)
    );
    if (reopenHist.length > 0) {
      reopened += reopenHist.length;
    } else if (t?.reopenedAt && isInMsWindow(t.reopenedAt, startMs, endMs)) {
      reopened += 1;
    }
  }

  return {
    inspections,
    newIssues,
    maximoRegistered,
    maintenanceClosed,
    leaderVerified,
    reopened,
  };
}

function hasAnyStoredPhoto(ev: FixtureEvaluation): boolean {
  const t = ev.maintenanceTicket;
  return Boolean(
    ev.hasPhoto ||
      ev.photoBase64 ||
      (typeof ev.mediaCount === 'number' && ev.mediaCount > 0) ||
      (Array.isArray(ev.media) && ev.media.length > 0) ||
      t?.hasClosurePhoto ||
      t?.closurePhotoBase64 ||
      t?.hasRejectionPhoto ||
      t?.lastRejectionPhotoBase64
  );
}

export function buildComprehensiveReport(input: {
  buildings: BuildingInfo[];
  evaluations: FixtureEvaluation[];
  config: ReportConfig;
  structuresByBuilding?: Record<string, BuildingStructure>;
  categories?: FacilityCategoryConfig[];
  nowDate?: Date;
}): ComprehensiveReportData {
  const {
    buildings,
    evaluations,
    config,
    structuresByBuilding = {},
    categories = [],
    nowDate = new Date(),
  } = input;

  const window = resolveDateWindow(
    config.periodPreset,
    config.customStartDate,
    config.customEndDate,
    nowDate
  );

  const selectedBuildingsSet = new Set(
    config.buildingIds.map((b) => b.toUpperCase()).filter(Boolean)
  );
  const scopedBuildings =
    selectedBuildingsSet.size > 0
      ? buildings.filter((b) => selectedBuildingsSet.has(b.id.toUpperCase()))
      : buildings;
  const scopedBuildingIdSet = new Set(scopedBuildings.map((b) => b.id.toUpperCase()));
  const buildingById = new Map(scopedBuildings.map((b) => [b.id.toUpperCase(), b]));

  const deptFilterSet = new Set(config.departments);
  const statusFilterSet = new Set(config.statuses);
  const ticketFilterSet = new Set(config.ticketStatuses);
  const typeFilterSet = new Set(config.fixtureTypeCodes.map((c) => c.toUpperCase()));

  // Clean non-deleted evaluations inside selected buildings
  const buildingScopedEvals = evaluations.filter(
    (e) =>
      e &&
      !e.isDeleted &&
      e.buildingId &&
      scopedBuildingIdSet.has(e.buildingId.toUpperCase())
  );

  // Filter by time window + attribute filters (without truncating)
  const matchedEvals = buildingScopedEvals.filter((ev) => {
    if (window.preset !== 'all') {
      const timestamps = getAllEvaluationTimestamps(ev);
      const anyInPeriod = timestamps.some((ts) =>
        isInMsWindow(ts, window.startMs, window.endMs)
      );
      if (!anyInPeriod) return false;
    }

    if (statusFilterSet.size > 0 && !statusFilterSet.has(ev.status)) {
      return false;
    }

    const tKey = getTicketStatusKey(ev);
    if (ticketFilterSet.size > 0 && !ticketFilterSet.has(tKey)) {
      return false;
    }

    const dept = resolveEvaluationDepartment(ev);
    if (deptFilterSet.size > 0 && !deptFilterSet.has(dept)) {
      return false;
    }

    const resolvedName = resolveFixtureDisplayName(
      ev,
      categories.length > 0 ? categories : undefined
    );
    const typeCodeUpper = (resolvedName.code || ev.fixtureTypeCode || '').toUpperCase();
    if (
      typeFilterSet.size > 0 &&
      !typeFilterSet.has(typeCodeUpper) &&
      !typeFilterSet.has((ev.fixtureTypeCode || '').toUpperCase())
    ) {
      return false;
    }

    return true;
  });

  const nowMs = nowDate.getTime();
  const detailItemsRaw: ReportDetailItem[] = matchedEvals.map((ev) => {
    const bId = ev.buildingId.toUpperCase();
    const b = buildingById.get(bId);
    const resolvedName = resolveFixtureDisplayName(
      ev,
      categories.length > 0 ? categories : undefined
    );
    const dept = resolveEvaluationDepartment(ev);
    const t = ev.maintenanceTicket;
    const tKey = getTicketStatusKey(ev);
    const refTimestamp = t?.reopenedAt || ev.updatedAt;
    const refMs = refTimestamp ? new Date(refTimestamp).getTime() : nowMs;
    const ageDays = Number.isNaN(refMs)
      ? 0
      : Math.max(0, Math.floor((nowMs - refMs) / (24 * 60 * 60 * 1000)));

    const defectIds = Array.isArray(ev.defects) ? ev.defects : [];

    return {
      id: ev.id,
      buildingId: bId,
      buildingNameAr: b?.nameAr || bId,
      wingId: Number(ev.wingId) || 1,
      zoneNameAr: getZoneNameAr(Number(ev.wingId) || 1, true),
      floor: Number(ev.floor) || 1,
      fixtureNameAr: resolvedName.nameAr,
      fixtureTypeCode: resolvedName.code || ev.fixtureTypeCode,
      fixtureIndex: Number(ev.fixtureIndex) || 1,
      status: ev.status,
      statusLabelAr: getStatusLabelAr(ev.status),
      defectIds,
      defectLabelsAr: defectIds.map(resolveDefectArabicLabel),
      department: dept,
      departmentNameAr: SERVICE_DEPARTMENTS[dept]?.nameAr || dept,
      ticketStatus: tKey,
      ticketStatusLabelAr: getTicketStatusLabelAr(tKey),
      maximoNumber: t?.maximoNumber,
      registeredAt: t?.registeredAt,
      closedAt: t?.closedAt,
      verifiedAt: t?.verifiedAt,
      updatedAt: ev.updatedAt,
      ageDays,
      inspectorName: config.hideInspectorNames ? undefined : ev.inspectorName,
      closedBy: config.hideInspectorNames ? undefined : t?.closedBy,
      notes: ev.notes,
      closureNotes: t?.closureNotes,
      rejectionReason: t?.lastRejectionReason,
      serviceRating: t?.serviceRating,
      hasAnyPhoto: hasAnyStoredPhoto(ev),
      evaluation: ev,
    };
  });

  // Sort detail items deterministically according to config.sortBy
  const statusWeight = (s: FixtureStatus) =>
    s === 'broken' ? 0 : s === 'needs_maintenance' ? 1 : 2;
  const detailItems = [...detailItemsRaw].sort((a, b) => {
    if (config.sortBy === 'building') {
      return a.buildingId.localeCompare(b.buildingId) || a.floor - b.floor || a.wingId - b.wingId;
    }
    if (config.sortBy === 'oldest_open') {
      return b.ageDays - a.ageDays || statusWeight(a.status) - statusWeight(b.status);
    }
    if (config.sortBy === 'newest') {
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    }
    // default 'severity' (completely unbiased across all defect types & departments)
    return (
      statusWeight(a.status) - statusWeight(b.status) ||
      b.defectIds.length - a.defectIds.length ||
      b.ageDays - a.ageDays ||
      a.buildingId.localeCompare(b.buildingId)
    );
  });

  // Executive KPIs across period + current coverage
  const currentActivity = countWindowActivity(matchedEvals, window.startMs, window.endMs);
  let previousDelta: PeriodKpiSummary['previousDelta'];
  if (config.comparePreviousPeriod && window.prevStartMs !== null && window.prevEndMs !== null) {
    // Use all building-scoped evals for previous window baseline
    const prevCandidates = buildingScopedEvals.filter((ev) => {
      if (deptFilterSet.size > 0 && !deptFilterSet.has(resolveEvaluationDepartment(ev))) {
        return false;
      }
      return getAllEvaluationTimestamps(ev).some((ts) =>
        isInMsWindow(ts, window.prevStartMs, window.prevEndMs)
      );
    });
    const prevAct = countWindowActivity(prevCandidates, window.prevStartMs, window.prevEndMs);
    previousDelta = {
      inspectionsDelta: currentActivity.inspections - prevAct.inspections,
      newIssuesDelta: currentActivity.newIssues - prevAct.newIssues,
      closedDelta: currentActivity.maintenanceClosed - prevAct.maintenanceClosed,
      verifiedDelta: currentActivity.leaderVerified - prevAct.leaderVerified,
    };
  }

  let operationalCount = 0;
  let needsMaintenanceCount = 0;
  let brokenCount = 0;
  let pendingLeaderApprovalCount = 0;

  for (const item of detailItems) {
    if (item.status === 'operational') operationalCount += 1;
    else if (item.status === 'needs_maintenance') needsMaintenanceCount += 1;
    else if (item.status === 'broken') brokenCount += 1;

    if (item.ticketStatus === 'pending_evaluation') pendingLeaderApprovalCount += 1;
  }

  // Building Rows + Leaders Rows (ZERO slicing - every scoped building included)
  let totalRequiredCampusFacilities = 0;
  let totalScannedFacilities = 0;
  const buildingRows: BuildingReportRow[] = [];
  const leaderRows: LeaderReportRow[] = [];

  for (const b of scopedBuildings) {
    const bId = b.id.toUpperCase();
    const structure = structuresByBuilding[bId] || b.structure;
    const allBEvals = buildingScopedEvals.filter((e) => e.buildingId.toUpperCase() === bId);
    const matchedBEvals = matchedEvals.filter((e) => e.buildingId.toUpperCase() === bId);
    const matchedBDetails = detailItems.filter((d) => d.buildingId === bId);

    const scannedKeys = new Set(
      allBEvals.map(
        (ev) => `${ev.floor}-${ev.wingId}-${ev.categoryCode}-${ev.fixtureTypeCode}-${ev.fixtureIndex}`
      )
    );
    const required =
      categories.length > 0
        ? computeRequiredFacilitiesForBuilding(b, structure, categories)
        : Math.max(scannedKeys.size, 0);
    const scanned = scannedKeys.size;
    const scanPct = required > 0 ? Math.min(100, Math.round((scanned / required) * 100)) : 0;

    totalRequiredCampusFacilities += required;
    totalScannedFacilities += scanned;

    const bActivity = countWindowActivity(matchedBEvals, window.startMs, window.endMs);
    const health =
      matchedBEvals.length > 0
        ? calculateWingHealth(matchedBEvals)
        : calculateWingHealth(allBEvals);

    let brokenB = 0;
    let warnB = 0;
    let pendingB = 0;
    let overdueB = 0;
    let docDefectTotal = 0;
    let docDefectWithPhoto = 0;
    let lastActivityIso: string | null = null;
    let detectedLeader = b.leaderName || `رائد ${bId}`;

    for (const d of matchedBDetails) {
      if (d.status === 'broken') brokenB += 1;
      if (d.status === 'needs_maintenance') warnB += 1;
      if (d.ticketStatus === 'pending_evaluation') pendingB += 1;
      if (isEvaluationOpenBacklog(d.evaluation) && d.ageDays >= config.slaOverdueDays) {
        overdueB += 1;
      }
      if (d.status !== 'operational') {
        docDefectTotal += 1;
        if (d.hasAnyPhoto) docDefectWithPhoto += 1;
      }
      if (d.updatedAt && (!lastActivityIso || d.updatedAt > lastActivityIso)) {
        lastActivityIso = d.updatedAt;
      }
      if (
        !config.hideInspectorNames &&
        d.evaluation.inspectorName &&
        !d.evaluation.inspectorName.includes('زائر') &&
        !d.evaluation.inspectorName.includes('المشرف')
      ) {
        detectedLeader = d.evaluation.inspectorName;
      }
    }

    buildingRows.push({
      buildingId: bId,
      number: b.number,
      nameAr: b.nameAr,
      leaderName: config.hideInspectorNames ? bId : detectedLeader,
      requiredFacilities: required,
      scannedFacilities: scanned,
      scanPct,
      healthScore: health,
      activeIssues: brokenB + warnB,
      brokenCount: brokenB,
      needsMaintenanceCount: warnB,
      periodInspections: bActivity.inspections,
      periodClosed: bActivity.maintenanceClosed + bActivity.leaderVerified,
      pendingApproval: pendingB,
      overdueCount: overdueB,
      lastActivityIso,
    });

    leaderRows.push({
      buildingId: bId,
      buildingNameAr: b.nameAr,
      leaderName: config.hideInspectorNames ? bId : detectedLeader,
      scanPct,
      scannedFacilities: scanned,
      requiredFacilities: required,
      periodInspections: bActivity.inspections,
      periodVerifiedClosures: bActivity.leaderVerified,
      pendingApprovalCount: pendingB,
      photoDocumentationPct:
        docDefectTotal > 0 ? Math.round((docDefectWithPhoto / docDefectTotal) * 100) : 100,
    });
  }

  buildingRows.sort((a, b) => a.number - b.number);
  leaderRows.sort((a, b) => b.scanPct - a.scanPct || b.periodInspections - a.periodInspections);

  // Department Breakdown
  const deptCounts = new Map<ServiceDepartment, DepartmentBreakdownRow>();
  for (const [deptKey, meta] of Object.entries(SERVICE_DEPARTMENTS) as Array<
    [ServiceDepartment, (typeof SERVICE_DEPARTMENTS)[ServiceDepartment]]
  >) {
    deptCounts.set(deptKey, {
      department: deptKey,
      nameAr: meta.nameAr,
      totalCount: 0,
      brokenCount: 0,
      needsMaintenanceCount: 0,
      openTicketsCount: 0,
      closedCount: 0,
      sharePct: 0,
    });
  }

  const typeCounts = new Map<string, FixtureTypeBreakdownRow>();
  const defectCounts = new Map<string, DefectFrequencyRow>();
  let totalDefectOccurrences = 0;

  for (const item of detailItems) {
    const dRow = deptCounts.get(item.department);
    if (dRow && item.status !== 'operational') {
      dRow.totalCount += 1;
      if (item.status === 'broken') dRow.brokenCount += 1;
      else dRow.needsMaintenanceCount += 1;
      if (isEvaluationOpenBacklog(item.evaluation)) dRow.openTicketsCount += 1;
      if (
        item.ticketStatus === 'pending_evaluation' ||
        item.ticketStatus === 'verified_closed'
      ) {
        dRow.closedCount += 1;
      }
    }

    const typeKey = item.fixtureTypeCode || 'OTH';
    const existingType = typeCounts.get(typeKey) || {
      code: typeKey,
      nameAr: item.fixtureNameAr || typeKey,
      totalCount: 0,
      activeIssuesCount: 0,
      brokenCount: 0,
      sharePct: 0,
    };
    existingType.totalCount += 1;
    if (item.status !== 'operational') existingType.activeIssuesCount += 1;
    if (item.status === 'broken') existingType.brokenCount += 1;
    typeCounts.set(typeKey, existingType);

    if (item.status !== 'operational') {
      for (const defectId of item.defectIds) {
        totalDefectOccurrences += 1;
        const meta = DEFECT_LABEL_MAP.get(defectId);
        const deptName = meta?.dept ? SERVICE_DEPARTMENTS[meta.dept]?.nameAr : item.departmentNameAr;
        const existingDef = defectCounts.get(defectId) || {
          defectId,
          labelAr: meta?.ar || defectId,
          departmentAr: deptName || '-',
          count: 0,
          sharePct: 0,
        };
        existingDef.count += 1;
        defectCounts.set(defectId, existingDef);
      }
    }
  }

  const totalIssueItems = brokenCount + needsMaintenanceCount;
  const departmentBreakdown = Array.from(deptCounts.values())
    .map((row) => ({
      ...row,
      sharePct: totalIssueItems > 0 ? Math.round((row.totalCount / totalIssueItems) * 100) : 0,
    }))
    .filter((row) => row.totalCount > 0)
    .sort((a, b) => b.totalCount - a.totalCount);

  const fixtureTypeBreakdown = Array.from(typeCounts.values())
    .map((row) => ({
      ...row,
      sharePct:
        detailItems.length > 0 ? Math.round((row.totalCount / detailItems.length) * 100) : 0,
    }))
    .sort((a, b) => b.activeIssuesCount - a.activeIssuesCount || b.totalCount - a.totalCount);

  const topDefects = Array.from(defectCounts.values())
    .map((row) => ({
      ...row,
      sharePct:
        totalDefectOccurrences > 0
          ? Math.round((row.count / totalDefectOccurrences) * 100)
          : 0,
    }))
    .sort((a, b) => b.count - a.count);

  // Maintenance & Maximo SLA Calculation
  const ticketCounts: Record<MaintenanceTicketStatus | 'no_ticket', number> = {
    open: 0,
    in_progress: 0,
    pending_evaluation: 0,
    reopened: 0,
    verified_closed: 0,
    no_ticket: 0,
  };
  let sumToMaximoHours = 0;
  let countToMaximo = 0;
  let sumToClosureHours = 0;
  let countToClosure = 0;
  let sumToVerifyHours = 0;
  let countToVerify = 0;
  let sumRating = 0;
  let ratedTicketsCount = 0;
  let reopenedTicketsCount = 0;
  let totalReopenEvents = 0;
  const overdueItems: ReportDetailItem[] = [];

  for (const item of detailItems) {
    ticketCounts[item.ticketStatus] += 1;
    const t = item.evaluation.maintenanceTicket;
    const hist = Array.isArray(item.evaluation.history) ? item.evaluation.history : [];
    const firstInspectionTs =
      [...hist]
        .reverse()
        .find((h) => h.action === 'inspection' && h.status !== 'operational')?.timestamp ||
      item.evaluation.updatedAt;
    const startMs = firstInspectionTs ? new Date(firstInspectionTs).getTime() : NaN;
    const regMs = t?.registeredAt ? new Date(t.registeredAt).getTime() : NaN;
    const closeMs = t?.closedAt ? new Date(t.closedAt).getTime() : NaN;
    const verMs = t?.verifiedAt ? new Date(t.verifiedAt).getTime() : NaN;

    if (!Number.isNaN(startMs) && !Number.isNaN(regMs) && regMs >= startMs) {
      sumToMaximoHours += (regMs - startMs) / (60 * 60 * 1000);
      countToMaximo += 1;
    }

    const closureAnchorMs = !Number.isNaN(regMs) ? regMs : startMs;
    if (!Number.isNaN(closureAnchorMs) && !Number.isNaN(closeMs) && closeMs >= closureAnchorMs) {
      sumToClosureHours += (closeMs - closureAnchorMs) / (60 * 60 * 1000);
      countToClosure += 1;
    }

    if (!Number.isNaN(closeMs) && !Number.isNaN(verMs) && verMs >= closeMs) {
      sumToVerifyHours += (verMs - closeMs) / (60 * 60 * 1000);
      countToVerify += 1;
    }

    if (typeof t?.serviceRating === 'number' && t.serviceRating >= 1 && t.serviceRating <= 5) {
      sumRating += t.serviceRating;
      ratedTicketsCount += 1;
    }

    if (t?.reopenedCount && t.reopenedCount > 0) {
      reopenedTicketsCount += 1;
      totalReopenEvents += t.reopenedCount;
    }

    if (isEvaluationOpenBacklog(item.evaluation) && item.ageDays >= config.slaOverdueDays) {
      overdueItems.push(item);
    }
  }

  overdueItems.sort((a, b) => b.ageDays - a.ageDays);

  // Photo Evidence Items (NO truncation!)
  const photoEvidenceItems =
    config.photoMode === 'none'
      ? []
      : detailItems.filter((item) => {
          if (!item.hasAnyPhoto) return false;
          if (config.photoMode === 'defects_only') {
            return item.status !== 'operational';
          }
          return true;
        });

  // Field Notes & Rejections Log (NO truncation!)
  const fieldNotes: FieldNoteLogRow[] = [];
  for (const item of detailItems) {
    const loc = `${item.buildingId} • ${item.zoneNameAr} • دور ${item.floor}`;
    if (item.notes && item.notes.trim()) {
      fieldNotes.push({
        fixtureId: item.id,
        buildingId: item.buildingId,
        locationAr: loc,
        fixtureNameAr: item.fixtureNameAr,
        timestamp: item.updatedAt,
        actorName: item.inspectorName || (config.hideInspectorNames ? 'فاحص ميداني' : 'رائد المبنى'),
        kindAr: 'ملاحظة فحص',
        text: item.notes.trim(),
      });
    }
    if (item.closureNotes && item.closureNotes.trim()) {
      fieldNotes.push({
        fixtureId: item.id,
        buildingId: item.buildingId,
        locationAr: loc,
        fixtureNameAr: item.fixtureNameAr,
        timestamp: item.closedAt || item.updatedAt,
        actorName: item.closedBy || (config.hideInspectorNames ? 'فني الصيانة' : 'فريق الصيانة'),
        kindAr: 'تقرير إغلاق الصيانة',
        text: item.closureNotes.trim(),
      });
    }
    if (item.rejectionReason && item.rejectionReason.trim()) {
      fieldNotes.push({
        fixtureId: item.id,
        buildingId: item.buildingId,
        locationAr: loc,
        fixtureNameAr: item.fixtureNameAr,
        timestamp: item.evaluation.maintenanceTicket?.reopenedAt || item.updatedAt,
        actorName: item.inspectorName || 'رائد المبنى',
        kindAr: 'سبب رفض الإغلاق وإعادة الفتح',
        text: item.rejectionReason.trim(),
      });
    }
  }
  fieldNotes.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  // Smart Data-Driven Recommendations
  const recommendations: string[] = [];
  const criticalBuildings = buildingRows
    .filter((b) => b.brokenCount > 0 || (b.healthScore !== null && b.healthScore < 70))
    .sort((a, b) => b.brokenCount - a.brokenCount || (a.healthScore ?? 100) - (b.healthScore ?? 100));

  if (criticalBuildings.length > 0) {
    const topNames = criticalBuildings
      .slice(0, 5)
      .map((b) => `${b.buildingId} (${b.brokenCount} معطل)`)
      .join('، ');
    recommendations.push(
      `توجيه فرق الصيانة الفورية إلى المباني الأكثر حرجاً: ${topNames}.`
    );
  }
  if (topDefects.length > 0) {
    const topThree = topDefects
      .slice(0, 3)
      .map((d) => `«${d.labelAr}» (${d.count} مرة)`)
      .join('، ');
    recommendations.push(
      `أكثر الأعطال تكراراً خلال الفترة: ${topThree}، ويُوصى بتوفير قطع الغيار والمعالجة الوقائية لها.`
    );
  }
  if (departmentBreakdown.length > 0) {
    const topDept = departmentBreakdown[0];
    recommendations.push(
      `يتصدر ${topDept.nameAr} حجم البلاغات بنسبة ${topDept.sharePct}% (${topDept.totalCount} مرفقاً)، ويُوصى بتكثيف الكادر الفني المخصص له خلال الفترة القادمة.`
    );
  }
  if (overdueItems.length > 0) {
    recommendations.push(
      `يوجد ${overdueItems.length} بلاغاً مفتوحاً تجاوز ${config.slaOverdueDays} أيام دون إغلاق، ويلزم رفع أولويتها ومتابعتها عبر ماكسمو.`
    );
  }
  if (pendingLeaderApprovalCount > 0) {
    recommendations.push(
      `توجد ${pendingLeaderApprovalCount} تذكرة منجزة من الصيانة بانتظار اعتماد وتقييم رواد المباني لإغلاقها نهائياً.`
    );
  }
  if (reopenedTicketsCount > 0) {
    recommendations.push(
      `أُعيد فتح ${reopenedTicketsCount} تذكرة بعد الرفض الميداني، ما يستدعي مراجعة جودة التنفيذ قبل إغلاق البلاغ.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'استقرار مؤشرات الأداء والسلامة ضمن النطاق المشمول، مع التوصية بمواصلة الجولات الدورية الوقائية.'
    );
  }

  const closureDenom = Math.max(1, currentActivity.newIssues);
  const closureRatePct =
    currentActivity.newIssues > 0
      ? Math.min(
          100,
          Math.round((currentActivity.maintenanceClosed / closureDenom) * 100)
        )
      : currentActivity.maintenanceClosed > 0
      ? 100
      : 0;

  const overallHealthScore = calculateWingHealth(matchedEvals);
  const scanCoveragePct =
    totalRequiredCampusFacilities > 0
      ? Math.min(100, Math.round((totalScannedFacilities / totalRequiredCampusFacilities) * 100))
      : 0;

  return {
    generatedAtIso: nowDate.toISOString(),
    referenceCode: `KSU-HS-${nowDate.getFullYear()}${String(nowDate.getMonth() + 1).padStart(
      2,
      '0'
    )}${String(nowDate.getDate()).padStart(2, '0')}`,
    window,
    scopedBuildingIds: scopedBuildings.map((b) => b.id.toUpperCase()),
    kpis: {
      totalMatchedFixtures: detailItems.length,
      operationalCount,
      needsMaintenanceCount,
      brokenCount,
      activeIssuesCount: brokenCount + needsMaintenanceCount,
      overallHealthScore,
      totalRequiredCampusFacilities,
      totalScannedFacilities,
      scanCoveragePct,
      periodInspectionsCount: currentActivity.inspections,
      periodNewIssuesCount: currentActivity.newIssues,
      periodMaximoRegisteredCount: currentActivity.maximoRegistered,
      periodMaintenanceClosedCount: currentActivity.maintenanceClosed,
      periodLeaderVerifiedCount: currentActivity.leaderVerified,
      periodReopenedCount: currentActivity.reopened,
      closureRatePct,
      pendingLeaderApprovalCount,
      previousDelta,
    },
    buildingRows,
    departmentBreakdown,
    fixtureTypeBreakdown,
    topDefects,
    slaSummary: {
      ticketCounts,
      avgTimeToMaximoHours:
        countToMaximo > 0 ? Math.round((sumToMaximoHours / countToMaximo) * 10) / 10 : null,
      avgTimeToClosureHours:
        countToClosure > 0 ? Math.round((sumToClosureHours / countToClosure) * 10) / 10 : null,
      avgTimeToVerifyHours:
        countToVerify > 0 ? Math.round((sumToVerifyHours / countToVerify) * 10) / 10 : null,
      avgServiceRating:
        ratedTicketsCount > 0 ? Math.round((sumRating / ratedTicketsCount) * 10) / 10 : null,
      ratedTicketsCount,
      reopenedTicketsCount,
      totalReopenEvents,
      overdueThresholdDays: config.slaOverdueDays,
      overdueItems,
    },
    leaderRows,
    detailItems,
    photoEvidenceItems,
    fieldNotes,
    recommendations,
  };
}

export function buildReportCsv(report: ComprehensiveReportData): string {
  const headers = [
    'رقم المرفق',
    'المبنى',
    'النطاق/الجناح',
    'الدور',
    'نوع المرفق',
    'الحالة',
    'الأعطال المرصودة',
    'القسم المختص',
    'حالة التذكرة',
    'رقم ماكسمو',
    'العمر بالأيام',
    'تاريخ التسجيل بماكسمو',
    'تاريخ إغلاق الصيانة',
    'تاريخ اعتماد الرائد',
    'آخر تحديث',
    'الفاحص',
    'الملاحظات',
    'ملاحظات الإغلاق',
  ];

  const lines = [headers.map(sanitizeCsvCell).join(',')];

  for (const row of report.detailItems) {
    lines.push(
      [
        row.id,
        `${row.buildingNameAr} (${row.buildingId})`,
        row.zoneNameAr,
        row.floor,
        row.fixtureNameAr,
        row.statusLabelAr,
        row.defectLabelsAr.join(' | '),
        row.departmentNameAr,
        row.ticketStatusLabelAr,
        row.maximoNumber || '',
        row.ageDays,
        formatEnDateTime(row.registeredAt),
        formatEnDateTime(row.closedAt),
        formatEnDateTime(row.verifiedAt),
        formatEnDateTime(row.updatedAt),
        row.inspectorName || 'مخفي',
        row.notes || '',
        row.closureNotes || '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

function escapeHtml(value: unknown): string {
  const str = value == null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function extractVaultPhotosForReport(
  item: ReportDetailItem,
  vault?: FacilityMediaVaultDoc,
  photoMode: ReportPhotoMode = 'all_before_after'
): Array<{ url: string; label: string }> {
  const photos: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();

  const pushUnique = (rawUrl: string | undefined, label: string) => {
    const safe = sanitizeSafeMediaDataUrl(rawUrl);
    if (!safe || !safe.startsWith('data:image/') || seen.has(safe)) return;
    seen.add(safe);
    photos.push({ url: safe, label });
  };

  if (vault?.media && vault.media.length > 0) {
    vault.media.forEach((m, idx) => {
      if (m.type === 'image') {
        pushUnique(
          m.url,
          vault.media!.length > 1 ? `صورة العطل (#${idx + 1})` : 'صورة العطل قبل الإصلاح'
        );
      }
    });
  } else {
    pushUnique(vault?.photoBase64 || item.evaluation.photoBase64, 'صورة العطل قبل الإصلاح');
  }

  if (photoMode === 'all_before_after') {
    pushUnique(
      vault?.closurePhotoBase64 || item.evaluation.maintenanceTicket?.closurePhotoBase64,
      'صورة الإغلاق بعد الإصلاح'
    );
    pushUnique(
      vault?.lastRejectionPhotoBase64 ||
        item.evaluation.maintenanceTicket?.lastRejectionPhotoBase64,
      'صورة إعادة الفتح / الرفض'
    );
  }

  return photos;
}

export function buildStandaloneHtmlReport(
  report: ComprehensiveReportData,
  config: ReportConfig,
  mediaMap: Record<string, FacilityMediaVaultDoc>
): string {
  const { sections } = config;
  const parts: string[] = [];

  parts.push(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(config.customTitle)}</title>
<style>
  @page { size: A4 ${config.printOrientation}; margin: 12mm; }
  body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; background: #fff; margin: 0; padding: 20px; line-height: 1.5; }
  .doc { max-width: 1120px; margin: 0 auto; }
  .header { border-bottom: 2px solid #cbd5e1; padding-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .title { font-size: 20px; font-weight: bold; margin: 0; }
  .subtitle { font-size: 12px; color: #475569; margin-top: 4px; }
  .meta { font-size: 11px; color: #475569; text-align: left; font-family: monospace; }
  .section { margin-top: 22px; break-inside: avoid-page; }
  .section h2 { font-size: 14px; background: #f1f5f9; padding: 8px 12px; border-right: 4px solid #1e40af; border-radius: 6px; margin: 0 0 10px 0; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; background: #f8fafc; text-align: center; }
  .kpi .val { font-size: 20px; font-weight: bold; font-family: monospace; margin-top: 4px; }
  .kpi .lbl { font-size: 11px; color: #475569; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  thead { display: table-header-group; }
  th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: right; vertical-align: top; }
  th { background: #f1f5f9; font-weight: bold; }
  tr { break-inside: avoid; }
  .photos-grid { display: grid; grid-template-columns: repeat(${config.photoColumns}, minmax(0, 1fr)); gap: 12px; }
  .photo-card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 10px; break-inside: avoid; background: #fff; }
  .photo-imgs { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 6px; margin-bottom: 8px; }
  .photo-imgs img { width: 100%; max-height: 190px; object-fit: cover; border-radius: 6px; border: 1px solid #e2e8f0; }
  .img-cap { font-size: 10px; color: #334155; text-align: center; margin-top: 2px; font-weight: bold; }
  .note { border: 1px solid #e2e8f0; padding: 10px; border-radius: 8px; margin-bottom: 8px; font-size: 11px; background: #f8fafc; break-inside: avoid; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 30px; margin-top: 28px; padding-top: 16px; border-top: 2px solid #cbd5e1; text-align: center; font-size: 12px; }
</style>
</head>
<body>
<div class="doc">`);

  if (sections.coverAndHeader) {
    parts.push(`<div class="header">
      <div>
        <h1 class="title">${escapeHtml(config.customTitle)}</h1>
        <div class="subtitle">جامعة الملك سعود • عمادة شؤون الطلاب • إدارة الإسكان الطلابي</div>
        <div class="subtitle">الفترة المشمولة: ${escapeHtml(report.window.labelAr)} (${escapeHtml(
      report.window.rangeText
    )}) • عدد المباني: ${report.scopedBuildingIds.length}</div>
      </div>
      <div class="meta">
        <div>المرجع: ${escapeHtml(report.referenceCode)}</div>
        <div>الإصدار: ${escapeHtml(formatEnDateTime(report.generatedAtIso))}</div>
      </div>
    </div>`);
  }

  if (sections.executiveKpis) {
    const k = report.kpis;
    parts.push(`<div class="section">
      <h2>الملخص التنفيذي ومؤشرات الأداء</h2>
      <div class="kpis">
        <div class="kpi"><div class="lbl">المرافق المطابقة</div><div class="val">${k.totalMatchedFixtures}</div></div>
        <div class="kpi"><div class="lbl">نسبة السلامة</div><div class="val">${
          k.overallHealthScore !== null ? `${k.overallHealthScore}%` : 'غير متوفر'
        }</div></div>
        <div class="kpi"><div class="lbl">معطل / خارج الخدمة</div><div class="val">${k.brokenCount}</div></div>
        <div class="kpi"><div class="lbl">يحتاج صيانة / نظافة</div><div class="val">${k.needsMaintenanceCount}</div></div>
        <div class="kpi"><div class="lbl">فحوصات الفترة</div><div class="val">${k.periodInspectionsCount}</div></div>
        <div class="kpi"><div class="lbl">مسجل في ماكسمو</div><div class="val">${k.periodMaximoRegisteredCount}</div></div>
        <div class="kpi"><div class="lbl">مغلق من الصيانة</div><div class="val">${k.periodMaintenanceClosedCount}</div></div>
        <div class="kpi"><div class="lbl">نسبة التغطية والمسح</div><div class="val">${k.scanCoveragePct}%</div></div>
      </div>
    </div>`);
  }

  if (sections.buildingsPerformance) {
    parts.push(`<div class="section">
      <h2>أداء جميع المباني المشمولة (${report.buildingRows.length} مبنى)</h2>
      <table>
        <thead><tr>
          <th>المبنى</th><th>نسبة المسح</th><th>السلامة</th><th>إجمالي الأعطال</th><th>معطل</th><th>يحتاج صيانة</th><th>فحوصات الفترة</th><th>منجز</th><th>بانتظار الرائد</th><th>متأخر</th>
        </tr></thead>
        <tbody>
          ${report.buildingRows
            .map(
              (b) => `<tr>
                <td>${escapeHtml(b.nameAr)} (${escapeHtml(b.buildingId)})</td>
                <td>${b.scanPct}% (${b.scannedFacilities}/${b.requiredFacilities})</td>
                <td>${b.healthScore !== null ? `${b.healthScore}%` : '-'}</td>
                <td>${b.activeIssues}</td>
                <td>${b.brokenCount}</td>
                <td>${b.needsMaintenanceCount}</td>
                <td>${b.periodInspections}</td>
                <td>${b.periodClosed}</td>
                <td>${b.pendingApproval}</td>
                <td>${b.overdueCount}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`);
  }

  if (sections.defectsAnalytics) {
    parts.push(`<div class="section">
      <h2>تحليل الأعطال حسب القسم الفني</h2>
      <table>
        <thead><tr><th>القسم</th><th>إجمالي الأعطال</th><th>معطل</th><th>يحتاج صيانة</th><th>مفتوح</th><th>مغلق</th><th>النسبة</th></tr></thead>
        <tbody>
          ${report.departmentBreakdown
            .map(
              (d) => `<tr><td>${escapeHtml(d.nameAr)}</td><td>${d.totalCount}</td><td>${d.brokenCount}</td><td>${d.needsMaintenanceCount}</td><td>${d.openTicketsCount}</td><td>${d.closedCount}</td><td>${d.sharePct}%</td></tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`);
  }

  if (sections.maintenanceSla) {
    const s = report.slaSummary;
    parts.push(`<div class="section">
      <h2>مؤشرات الصيانة وماكسمو واتفاقية مستوى الخدمة (SLA)</h2>
      <div class="kpis">
        <div class="kpi"><div class="lbl">متوسط وقت التسجيل بماكسمو</div><div class="val">${
          s.avgTimeToMaximoHours !== null ? `${s.avgTimeToMaximoHours} س` : '-'
        }</div></div>
        <div class="kpi"><div class="lbl">متوسط وقت الإغلاق</div><div class="val">${
          s.avgTimeToClosureHours !== null ? `${s.avgTimeToClosureHours} س` : '-'
        }</div></div>
        <div class="kpi"><div class="lbl">متوسط تقييم الخدمة</div><div class="val">${
          s.avgServiceRating !== null ? `${s.avgServiceRating} / 5` : '-'
        }</div></div>
        <div class="kpi"><div class="lbl">المتأخرة (&ge; ${s.overdueThresholdDays} أيام)</div><div class="val">${
      s.overdueItems.length
    }</div></div>
      </div>
    </div>`);
  }

  if (sections.leadersPerformance) {
    parts.push(`<div class="section">
      <h2>أداء والتزام رواد المباني (${report.leaderRows.length})</h2>
      <table>
        <thead><tr><th>المبنى</th><th>الرائد</th><th>إنجاز المسح</th><th>فحوصات الفترة</th><th>الاعتمادات</th><th>بانتظار الاعتماد</th><th>التوثيق بالصور</th></tr></thead>
        <tbody>
          ${report.leaderRows
            .map(
              (l) => `<tr><td>${escapeHtml(l.buildingNameAr)} (${escapeHtml(l.buildingId)})</td><td>${escapeHtml(l.leaderName)}</td><td>${l.scanPct}%</td><td>${l.periodInspections}</td><td>${l.periodVerifiedClosures}</td><td>${l.pendingApprovalCount}</td><td>${l.photoDocumentationPct}%</td></tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`);
  }

  if (sections.fullDetailsTable) {
    parts.push(`<div class="section">
      <h2>الجدول التفصيلي الكامل لجميع المرافق والبلاغات (${report.detailItems.length})</h2>
      <table>
        <thead><tr><th>المعرف</th><th>الموقع</th><th>المرفق</th><th>الحالة</th><th>الأعطال</th><th>القسم</th><th>التذكرة</th><th>ماكسمو</th><th>آخر تحديث</th></tr></thead>
        <tbody>
          ${report.detailItems
            .map(
              (item) => `<tr>
                <td style="font-family:monospace">${escapeHtml(item.id)}</td>
                <td>${escapeHtml(item.buildingId)} • ${escapeHtml(item.zoneNameAr)} • دور ${item.floor}</td>
                <td>${escapeHtml(item.fixtureNameAr)}</td>
                <td>${escapeHtml(item.statusLabelAr)}</td>
                <td>${escapeHtml(item.defectLabelsAr.join('، ') || '-')}</td>
                <td>${escapeHtml(item.departmentNameAr)}</td>
                <td>${escapeHtml(item.ticketStatusLabelAr)}</td>
                <td style="font-family:monospace">${escapeHtml(item.maximoNumber || '-')}</td>
                <td style="font-family:monospace">${escapeHtml(formatEnDate(item.updatedAt))}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>`);
  }

  if (sections.photographicEvidence && report.photoEvidenceItems.length > 0) {
    parts.push(`<div class="section">
      <h2>ملحق التوثيق المصور الكامل بدون اقتطاع (${report.photoEvidenceItems.length} مرفقاً)</h2>
      <div class="photos-grid">
        ${report.photoEvidenceItems
          .map((item) => {
            const imgs = extractVaultPhotosForReport(item, mediaMap[item.id], config.photoMode);
            return `<div class="photo-card">
              ${
                imgs.length > 0
                  ? `<div class="photo-imgs">${imgs
                      .map(
                        (im) =>
                          `<div><img src="${im.url}" alt="${escapeHtml(item.id)}" /><div class="img-cap">${escapeHtml(im.label)}</div></div>`
                      )
                      .join('')}</div>`
                  : `<div style="font-size:11px;color:#64748b;padding:12px 0">لا توجد صور محملة لهذا السجل</div>`
              }
              <div style="font-family:monospace;font-weight:bold;font-size:11px;color:#1e40af">${escapeHtml(
                item.id
              )}</div>
              <div style="font-size:11px;font-weight:bold">${escapeHtml(item.buildingId)} • ${escapeHtml(
              item.zoneNameAr
            )} • دور ${item.floor} — ${escapeHtml(item.fixtureNameAr)}</div>
              <div style="font-size:10px;color:#475569">${escapeHtml(item.statusLabelAr)} | ${escapeHtml(
              item.defectLabelsAr.join('، ') || '-'
            )}${item.maximoNumber ? ` | ماكسمو: ${escapeHtml(item.maximoNumber)}` : ''}</div>
            </div>`;
          })
          .join('')}
      </div>
    </div>`);
  }

  if (sections.fieldNotesLog && report.fieldNotes.length > 0) {
    parts.push(`<div class="section">
      <h2>سجل الملاحظات الميدانية وأسباب الرفض (${report.fieldNotes.length})</h2>
      ${report.fieldNotes
        .map(
          (n) => `<div class="note">
            <strong>${escapeHtml(n.kindAr)}</strong> — <span style="font-family:monospace">${escapeHtml(
            n.fixtureId
          )}</span> (${escapeHtml(n.locationAr)}) • ${escapeHtml(formatEnDateTime(n.timestamp))}
            <div style="margin-top:4px">${escapeHtml(n.text)}</div>
          </div>`
        )
        .join('')}
    </div>`);
  }

  if (sections.recommendationsAndSignoff) {
    parts.push(`<div class="section">
      <h2>التوصيات والاعتماد الرسمي</h2>
      <ol style="font-size:12px;padding-right:18px">
        ${report.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
      </ol>
      ${
        config.customAdminNotes.trim()
          ? `<div class="note"><strong>ملاحظات وتوجيهات إضافية من الإدارة:</strong><div>${escapeHtml(
              config.customAdminNotes.trim()
            )}</div></div>`
          : ''
      }
      <div class="sign">
        <div><strong>ممثل رواد المباني / الجودة</strong><div style="color:#64748b;font-size:10px">الاعتماد الميداني</div></div>
        <div><strong>إدارة الإسكان والتشغيل</strong><div style="color:#64748b;font-size:10px">الاطلاع والتنفيذ</div></div>
      </div>
    </div>`);
  }

  parts.push('</div></body></html>');
  return parts.join('\n');
}
