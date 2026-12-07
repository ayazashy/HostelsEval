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
import {
  buildInstitutionalReportDocument,
  formatArabicDays,
} from './reportDocumentBuilder.ts';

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
  preparedBy?: string;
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
    nameAr: 'تقرير تنفيذي موجز',
    descAr: 'ملخص الأرقام والمؤشرات وجاهزية المباني والأعطال المتكررة والتوصيات الإدارية',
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
    nameAr: 'تقرير تشغيلي تفصيلي شامل',
    descAr: 'جميع المباني، السجل التفصيلي للبلاغات، مؤشرات الصيانة والرواد، والتوثيق المصور',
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
    nameAr: 'تقرير الصيانة وماكسمو',
    descAr: 'تحليل الأقسام الفنية وأرقام ماكسمو ومتوسط زمن الإغلاق والبلاغات المتأخرة',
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
    nameAr: 'تقرير التوثيق الميداني المصور',
    descAr: 'توثيق مصور ومنظم حسب المبنى للمرافق المتأثرة (قبل وبعد المعالجة)',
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
      ? `تقرير الأداء والمتابعة الميدانية لمرافق مبنى ${scopedBuildingId}`
      : 'تقرير الأداء والمتابعة الميدانية لمرافق الإسكان الطلابي',
    preparedBy: 'إدارة الإسكان الطلابي — وحدة المتابعة والجودة',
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
      `رصد ${overdueItems.length} بلاغاً مفتوحاً تجاوز المدة المستهدفة (${formatArabicDays(
        config.slaOverdueDays
      )})، ويلزم رفع أولويتها ومتابعة إغلاقها عبر نظام ماكسمو.`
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
          vault.media!.length > 1 ? `صورة العطل (${idx + 1})` : 'صورة العطل قبل المعالجة'
        );
      }
    });
  } else {
    pushUnique(vault?.photoBase64 || item.evaluation.photoBase64, 'صورة العطل قبل المعالجة');
  }

  if (photoMode === 'all_before_after') {
    pushUnique(
      vault?.closurePhotoBase64 || item.evaluation.maintenanceTicket?.closurePhotoBase64,
      'صورة التوثيق بعد المعالجة'
    );
    pushUnique(
      vault?.lastRejectionPhotoBase64 ||
        item.evaluation.maintenanceTicket?.lastRejectionPhotoBase64,
      'صورة إعادة الفتح للمراجعة'
    );
  }

  return photos;
}

export function buildStandaloneHtmlReport(
  report: ComprehensiveReportData,
  config: ReportConfig,
  mediaMap: Record<string, FacilityMediaVaultDoc>,
  logoDataUrl?: string
): string {
  return buildInstitutionalReportDocument(report, config, mediaMap, {
    logoDataUrl,
    isScreenPreview: false,
  });
}
