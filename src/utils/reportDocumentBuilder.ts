// ============================================================================
// HostelsEval — Institutional A4 Official Report Document Builder
// Single Source of Truth for:
//   1. Isolated WYSIWYG Preview
//   2. Isolated Vector PDF / Official Print (Zero SPA webpage bleed)
//   3. Archival Offline Standalone HTML Document
//   4. Microsoft Word (.doc) Export
// Pure HTML/CSS + Vector SVG (Zero inline <script> tags, 100% CSP-compliant)
// ============================================================================

import type { FacilityMediaVaultDoc } from '../types/hostel.ts';
import type {
  ComprehensiveReportData,
  ReportConfig,
  ReportDetailItem,
  ReportPhotoMode,
} from './reportEngine.ts';
import { sanitizeSafeMediaDataUrl } from './urlSanitizer.ts';

function formatDocDate(input?: string | number | Date | null): string {
  if (!input && input !== 0) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

function formatDocDateTime(input?: string | number | Date | null): string {
  if (!input && input !== 0) return '—';
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${formatDocDate(d)} ${hh}:${mi}`;
}

function collectSafePhotosForDoc(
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

export interface DocumentRenderOptions {
  /** Base64 data URI of official housing logo (embedded inline so offline/print never breaks) */
  logoDataUrl?: string;
  /** Optional base href for resolving local ./fonts/fonts.css in same-origin iframe preview/print */
  baseHref?: string;
  /** Optional screen preview pagination limits (omitted for Print/PDF/HTML/Word full exports) */
  previewLimits?: {
    detailsSlice?: { start: number; end: number };
    photosSlice?: { start: number; end: number };
    notesSlice?: { start: number; end: number };
  };
  /** Visual sheet-frame styling for on-screen iframe preview */
  isScreenPreview?: boolean;
  /** Add Microsoft Word XML namespaces & MSO page-break rules when exporting .doc */
  forWordExport?: boolean;
}

const ARABIC_ORDINALS = [
  'أولاً',
  'ثانياً',
  'ثالثاً',
  'رابعاً',
  'خامساً',
  'سادساً',
  'سابعاً',
  'ثامناً',
  'تاسعاً',
  'عاشراً',
];

function escapeHtml(value: unknown): string {
  const str = value == null ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatArabicDays(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return 'أقل من يوم';
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومان';
  if (days >= 3 && days <= 10) return `${days} أيام`;
  return `${days} يوماً`;
}

export function formatArabicHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return 'غير متوفر';
  if (hours < 1) return 'أقل من ساعة';
  const rounded = Math.round(hours * 10) / 10;
  if (rounded === 1) return 'ساعة واحدة';
  if (rounded === 2) return 'ساعتان';
  if (rounded >= 3 && rounded <= 10 && Number.isInteger(rounded)) return `${rounded} ساعات`;
  return `${rounded} ساعة`;
}

function formatArabicCount(count: number, singular: string, dual: string, plural: string, accusative: string): string {
  if (count === 0) return `0 ${plural}`;
  if (count === 1) return `1 ${singular}`;
  if (count === 2) return dual;
  if (count >= 3 && count <= 10) return `${count} ${plural}`;
  return `${count} ${accusative}`;
}

function getStatusPillClass(status: ReportDetailItem['status']): string {
  if (status === 'broken') return 'pill pill-critical';
  if (status === 'needs_maintenance') return 'pill pill-warning';
  return 'pill pill-good';
}

function getHealthColorClass(score: number | null): string {
  if (score === null) return 'text-muted';
  if (score >= 80) return 'text-good';
  if (score >= 50) return 'text-warning';
  return 'text-critical';
}

function renderStatusDistributionChart(
  operational: number,
  needsMaint: number,
  broken: number
): string {
  const total = operational + needsMaint + broken;
  if (total <= 0) return '';
  const opPct = Math.round((operational / total) * 100);
  const nmPct = Math.round((needsMaint / total) * 100);
  const brPct = Math.max(0, 100 - opPct - nmPct);

  const opW = (operational / total) * 100;
  const nmW = (needsMaint / total) * 100;
  const brW = Math.max(0, 100 - opW - nmW);

  return `
  <div class="chart-card">
    <div class="chart-title">توزيع حالة المرافق المشمولة بالتقرير</div>
    <svg viewBox="0 0 100 10" preserveAspectRatio="none" width="100%" height="20" role="img" aria-label="توزيع حالة المرافق" style="display:block;border-radius:6px;overflow:hidden;">
      ${opW > 0 ? `<rect x="0" y="0" width="${opW.toFixed(2)}" height="10" fill="#15803d" />` : ''}
      ${nmW > 0 ? `<rect x="${opW.toFixed(2)}" y="0" width="${nmW.toFixed(2)}" height="10" fill="#d97706" />` : ''}
      ${brW > 0 ? `<rect x="${(opW + nmW).toFixed(2)}" y="0" width="${brW.toFixed(2)}" height="10" fill="#dc2626" />` : ''}
    </svg>
    <div class="chart-legend">
      <div class="legend-item"><span class="dot" style="background:#15803d"></span><span>سليم: <strong>${operational}</strong> (${opPct}%)</span></div>
      <div class="legend-item"><span class="dot" style="background:#d97706"></span><span>يحتاج صيانة أو نظافة: <strong>${needsMaint}</strong> (${nmPct}%)</span></div>
      <div class="legend-item"><span class="dot" style="background:#dc2626"></span><span>معطل / خارج الخدمة: <strong>${broken}</strong> (${brPct}%)</span></div>
    </div>
  </div>`;
}

function renderDepartmentBarChart(report: ComprehensiveReportData): string {
  const rows = report.departmentBreakdown;
  if (rows.length === 0) return '';

  const maxVal = Math.max(1, ...rows.map((r) => r.totalCount));

  return `
  <div class="chart-card">
    <div class="chart-title">التوزيع النسبي للأعطال حسب القسم المختص</div>
    <table class="dept-chart-table" role="presentation">
      <tbody>
        ${rows
          .map((d) => {
            const totalPct = Math.max(2, Math.round((d.totalCount / maxVal) * 100));
            const brokenPct = Math.round((d.brokenCount / maxVal) * 100);
            const warnPct = Math.max(0, totalPct - brokenPct);
            return `<tr>
              <td class="dept-chart-label">${escapeHtml(d.nameAr)}</td>
              <td class="dept-chart-bar-cell">
                <div class="dept-bar-track">
                  <svg viewBox="0 0 100 10" preserveAspectRatio="none" width="100%" height="14" style="display:block;">
                    <rect x="0" y="0" width="100" height="10" fill="#e2e8f0" />
                    ${
                      brokenPct > 0
                        ? `<rect x="${100 - brokenPct}" y="0" width="${brokenPct}" height="10" fill="#dc2626" />`
                        : ''
                    }
                    ${
                      warnPct > 0
                        ? `<rect x="${100 - brokenPct - warnPct}" y="0" width="${warnPct}" height="10" fill="#d97706" />`
                        : ''
                    }
                  </svg>
                </div>
              </td>
              <td class="dept-chart-val mono">${d.totalCount} (${d.sharePct}%)</td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
    <div class="chart-legend">
      <div class="legend-item"><span class="dot" style="background:#dc2626"></span><span>معطل / خارج الخدمة</span></div>
      <div class="legend-item"><span class="dot" style="background:#d97706"></span><span>يحتاج صيانة أو نظافة</span></div>
    </div>
  </div>`;
}

function renderRunningPageHeader(report: ComprehensiveReportData, config: ReportConfig): string {
  return `
  <div class="running-header">
    <div class="rh-right">لجنة الابتكار والتطوير التقني • منصة متابعة مرافق الإسكان الطلابي</div>
    <div class="rh-left">${escapeHtml(config.customTitle)} &nbsp;|&nbsp; ${escapeHtml(
      report.referenceCode
    )}</div>
  </div>`;
}

function buildSectionHeading(ordinalIdx: number, titleAr: string, subtitleAr?: string): string {
  const ord = ARABIC_ORDINALS[ordinalIdx] || `${ordinalIdx + 1}`;
  return `
  <div class="section-heading">
    <div class="section-heading-main">
      <span class="section-ordinal">${ord}:</span>
      <span>${escapeHtml(titleAr)}</span>
    </div>
    ${subtitleAr ? `<div class="section-subtitle">${escapeHtml(subtitleAr)}</div>` : ''}
  </div>`;
}

/**
 * Generates the complete, publication-grade A4 RTL Institutional Report HTML document.
 * Shared across Isolated Preview, Isolated Print/PDF, Archival HTML Download, and Word (.doc) Export.
 */
export function buildInstitutionalReportDocument(
  report: ComprehensiveReportData,
  config: ReportConfig,
  mediaMap: Record<string, FacilityMediaVaultDoc>,
  options: DocumentRenderOptions = {}
): string {
  const { sections } = config;
  const {
    logoDataUrl,
    baseHref,
    previewLimits,
    isScreenPreview = false,
    forWordExport = false,
  } = options;

  const logoSrc = logoDataUrl || './housing-logo.png';
  const preparedBy = config.preparedBy?.trim() || 'لجنة الابتكار والتطوير التقني';
  const scopeLabel =
    report.scopedBuildingIds.length === 1
      ? `مبنى ${report.scopedBuildingIds[0]}`
      : report.scopedBuildingIds.length >= 34
      ? `جميع المباني السكنية (${report.scopedBuildingIds.length} مبنى)`
      : `${formatArabicCount(
          report.scopedBuildingIds.length,
          'مبنى',
          'مبنيان',
          'مبانٍ',
          'مبنى'
        )} (${report.scopedBuildingIds.join('، ')})`;

  // Build dynamic ordered Table of Contents from active sections
  const activeTocItems: Array<{ key: string; title: string }> = [];
  if (sections.executiveKpis) {
    activeTocItems.push({ key: 'executiveKpis', title: 'الملخص التنفيذي ومؤشرات الأداء العامة' });
  }
  if (sections.buildingsPerformance) {
    activeTocItems.push({ key: 'buildingsPerformance', title: 'تقييم جاهزية وأداء المباني السكنية' });
  }
  if (sections.defectsAnalytics) {
    activeTocItems.push({ key: 'defectsAnalytics', title: 'التحليل الفني للأعطال والتخصصات' });
  }
  if (sections.maintenanceSla) {
    activeTocItems.push({ key: 'maintenanceSla', title: 'كفاءة الصيانة وماكسمو وزمن الاستجابة' });
  }
  if (sections.leadersPerformance) {
    activeTocItems.push({ key: 'leadersPerformance', title: 'متابعة والتزام رواد المباني السكنية' });
  }
  if (sections.fullDetailsTable) {
    activeTocItems.push({ key: 'fullDetailsTable', title: 'السجل التفصيلي للبلاغات والمرافق' });
  }
  if (sections.photographicEvidence && config.photoMode !== 'none') {
    activeTocItems.push({ key: 'photographicEvidence', title: 'ملحق التوثيق الميداني المصور' });
  }
  if (sections.fieldNotesLog && report.fieldNotes.length > 0) {
    activeTocItems.push({ key: 'fieldNotesLog', title: 'سجل الملاحظات والتقارير الميدانية' });
  }
  if (sections.recommendationsAndSignoff) {
    activeTocItems.push({ key: 'recommendationsAndSignoff', title: 'التوصيات التنفيذية والرفع للمتابعة' });
  }

  let sectionIndex = 0;
  const nextOrdinal = () => sectionIndex++;
  let isFirstContentSection = !sections.coverAndHeader;

  const sectionOpenTag = () => {
    const cls = isFirstContentSection ? 'report-section first-section' : 'report-section page-break';
    isFirstContentSection = false;
    return `<section class="${cls}">`;
  };

  const parts: string[] = [];

  const htmlOpen = forWordExport
    ? `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="ar" dir="rtl">`
    : `<html lang="ar" dir="rtl">`;

  parts.push(`<!doctype html>
${htmlOpen}
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${baseHref ? `<base href="${escapeHtml(baseHref)}" />` : ''}
<title>${escapeHtml(config.customTitle)} - ${escapeHtml(report.referenceCode)}</title>
${baseHref ? `<link rel="stylesheet" href="./fonts/fonts.css" />` : ''}
<style>
  @page {
    size: A4 ${config.printOrientation};
    margin: 14mm 13mm 16mm 13mm;
    @bottom-center {
      content: "إعداد وتطوير: لجنة الابتكار والتطوير التقني   |   صفحة " counter(page) " من " counter(pages);
      font-family: 'Cairo', Tahoma, Arial, sans-serif;
      font-size: 9pt;
      color: #64748b;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    direction: rtl;
    text-align: right;
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
    color: #0f172a;
    background: ${isScreenPreview ? '#e2e8f0' : '#ffffff'};
    line-height: 1.55;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .document-shell {
    max-width: ${config.printOrientation === 'landscape' ? '1120px' : '820px'};
    margin: ${isScreenPreview ? '18px auto 32px auto' : '0 auto'};
    padding: ${isScreenPreview ? '0 14px' : '0'};
  }
  .cover-page, .report-section {
    background: #ffffff;
    ${
      isScreenPreview
        ? 'padding: 32px 34px; margin-bottom: 22px; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);'
        : 'padding: 0;'
    }
  }
  .cover-page {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    min-height: ${isScreenPreview ? '720px' : '258mm'};
    page-break-after: always;
    break-after: page;
  }
  .page-break {
    page-break-before: always;
    break-before: page;
    mso-page-break-before: always;
  }

  /* Cover Design */
  .cover-top-bar {
    background: #0f294a;
    color: #ffffff;
    padding: 18px 22px;
    border-radius: 10px;
    border-bottom: 4px solid #b48a3e;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .cover-org {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .cover-org-kicker { font-size: 11px; color: #cbd5e1; font-weight: 600; }
  .cover-org-main { font-size: 16px; font-weight: 800; color: #ffffff; }
  .cover-org-sub { font-size: 12px; color: #e2e8f0; }
  .cover-logo-box {
    background: #ffffff;
    padding: 8px 14px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cover-logo-box img { height: 48px; width: auto; max-width: 150px; object-fit: contain; display: block; }

  .cover-hero {
    margin: 34px 0 24px 0;
    padding: 24px 24px;
    border-right: 5px solid #0f294a;
    background: #f8fafc;
    border-radius: 8px;
    border-top: 1px solid #e2e8f0;
    border-bottom: 1px solid #e2e8f0;
    border-left: 1px solid #e2e8f0;
  }
  .cover-doc-type {
    display: inline-block;
    font-size: 11px;
    font-weight: 700;
    color: #0f294a;
    background: #dbeafe;
    padding: 3px 10px;
    border-radius: 999px;
    margin-bottom: 10px;
  }
  .cover-title {
    font-size: 24px;
    font-weight: 800;
    color: #0f172a;
    margin: 0 0 8px 0;
    line-height: 1.35;
  }
  .cover-subtitle {
    font-size: 13px;
    color: #475569;
    margin: 0;
  }

  .meta-grid {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 22px;
    font-size: 12px;
  }
  .meta-grid td {
    border: 1px solid #cbd5e1;
    padding: 9px 12px;
    vertical-align: top;
  }
  .meta-label {
    background: #f1f5f9;
    color: #334155;
    font-weight: 700;
    width: 22%;
    white-space: nowrap;
  }
  .meta-val {
    background: #ffffff;
    color: #0f172a;
    font-weight: 600;
    width: 28%;
  }

  .toc-box {
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 16px 20px;
    background: #ffffff;
    margin-bottom: 24px;
  }
  .toc-title {
    font-size: 13px;
    font-weight: 800;
    color: #0f294a;
    margin: 0 0 10px 0;
    padding-bottom: 6px;
    border-bottom: 2px solid #e2e8f0;
  }
  .toc-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 20px;
    font-size: 12px;
  }
  .toc-item {
    display: flex;
    align-items: baseline;
    gap: 6px;
    color: #1e293b;
    padding: 3px 0;
    border-bottom: 1px dotted #cbd5e1;
  }
  .toc-ord { font-weight: 800; color: #0f294a; min-width: 44px; }

  .cover-footer {
    border-top: 2px solid #cbd5e1;
    padding-top: 12px;
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #64748b;
  }

  /* Running Header inside every section */
  .running-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding-bottom: 8px;
    margin-bottom: 14px;
    border-bottom: 1px solid #cbd5e1;
    font-size: 10px;
    color: #64748b;
  }
  .rh-right { font-weight: 700; color: #334155; }
  .rh-left { font-family: 'JetBrains Mono', monospace; direction: ltr; }

  /* Section Headings */
  .section-heading {
    background: #f1f5f9;
    border-right: 5px solid #0f294a;
    border-radius: 6px;
    padding: 10px 14px;
    margin-bottom: 16px;
    break-after: avoid;
    page-break-after: avoid;
  }
  .section-heading-main {
    font-size: 15px;
    font-weight: 800;
    color: #0f294a;
  }
  .section-ordinal { color: #b48a3e; margin-left: 6px; }
  .section-subtitle { font-size: 11px; color: #475569; margin-top: 2px; }

  /* KPI Cards */
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 16px;
  }
  .kpi-card {
    border: 1px solid #cbd5e1;
    border-top: 3px solid #0f294a;
    border-radius: 8px;
    padding: 11px 10px;
    background: #f8fafc;
    text-align: center;
    break-inside: avoid;
  }
  .kpi-card.kpi-critical { border-top-color: #dc2626; background: #fef2f2; }
  .kpi-card.kpi-warning { border-top-color: #d97706; background: #fffbeb; }
  .kpi-card.kpi-good { border-top-color: #15803d; background: #f0fdf4; }
  .kpi-label { font-size: 11px; color: #475569; font-weight: 700; }
  .kpi-value {
    font-size: 22px;
    font-weight: 800;
    color: #0f172a;
    font-family: 'JetBrains Mono', monospace;
    margin-top: 4px;
    line-height: 1.2;
  }
  .kpi-sub { font-size: 10px; color: #64748b; margin-top: 3px; font-family: 'JetBrains Mono', monospace; }

  /* Charts */
  .chart-card {
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 14px 16px;
    background: #ffffff;
    margin-bottom: 16px;
    break-inside: avoid;
  }
  .chart-title {
    font-size: 12px;
    font-weight: 800;
    color: #0f294a;
    margin-bottom: 10px;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 10px;
    font-size: 11px;
    color: #334155;
  }
  .legend-item { display: inline-flex; align-items: center; gap: 6px; }
  .dot { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

  .dept-chart-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }
  .dept-chart-table td {
    padding: 5px 4px;
    vertical-align: middle;
    border: none;
  }
  .dept-chart-label {
    width: 30%;
    font-size: 11px;
    font-weight: 700;
    color: #0f172a;
    text-align: right;
    word-break: break-word;
  }
  .dept-chart-bar-cell {
    width: 54%;
    padding-left: 8px;
    padding-right: 8px;
  }
  .dept-bar-track {
    width: 100%;
    height: 14px;
    border-radius: 4px;
    overflow: hidden;
    background: #e2e8f0;
  }
  .dept-chart-val {
    width: 16%;
    font-size: 11px;
    font-weight: 700;
    color: #334155;
    text-align: left;
    white-space: nowrap;
  }

  /* Tables */
  table.data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 10.5px;
    margin-bottom: 16px;
    table-layout: auto;
  }
  table.data-table thead { display: table-header-group; }
  table.data-table tr { break-inside: avoid; page-break-inside: avoid; }
  table.data-table th {
    background: #0f294a;
    color: #ffffff;
    font-weight: 700;
    padding: 7px 6px;
    border: 1px solid #0f294a;
    text-align: right;
    white-space: normal;
    line-height: 1.3;
  }
  table.data-table td {
    padding: 6px 6px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
    color: #1e293b;
    overflow-wrap: break-word;
    word-break: break-word;
  }
  table.data-table tbody tr:nth-child(even) { background: #f8fafc; }
  .mono { font-family: 'JetBrains Mono', monospace; direction: ltr; unicode-bidi: embed; }
  .bold { font-weight: 700; }
  .text-good { color: #15803d; font-weight: 700; }
  .text-warning { color: #b45309; font-weight: 700; }
  .text-critical { color: #b91c1c; font-weight: 700; }
  .text-muted { color: #64748b; }

  .pill {
    display: inline-block;
    padding: 2px 7px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
  }
  .pill-good { background: #dcfce7; color: #166534; }
  .pill-warning { background: #fef3c7; color: #92400e; }
  .pill-critical { background: #fee2e2; color: #991b1b; }

  .sub-block-title {
    font-size: 12px;
    font-weight: 800;
    color: #0f294a;
    margin: 14px 0 8px 0;
    padding-bottom: 4px;
    border-bottom: 1px solid #cbd5e1;
    break-after: avoid;
  }

  /* Two-Column Grid */
  .two-col {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }

  /* Photographic Evidence Grouped by Building */
  .photo-building-group {
    margin-bottom: 18px;
  }
  .photo-building-banner {
    background: #e2e8f0;
    color: #0f294a;
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 800;
    margin-bottom: 10px;
    break-after: avoid;
  }
  .photos-grid {
    display: grid;
    grid-template-columns: repeat(${config.photoColumns}, minmax(0, 1fr));
    gap: 12px;
  }
  .photo-card {
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    padding: 10px;
    background: #ffffff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .photo-imgs {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 6px;
    margin-bottom: 8px;
  }
  .photo-frame {
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    overflow: hidden;
    background: #f8fafc;
  }
  .photo-frame img {
    width: 100%;
    height: 155px;
    object-fit: cover;
    display: block;
  }
  .photo-caption {
    font-size: 10px;
    font-weight: 700;
    color: #334155;
    text-align: center;
    padding: 3px 4px;
    background: #f1f5f9;
  }
  .photo-meta {
    font-size: 10.5px;
    color: #334155;
    border-top: 1px solid #e2e8f0;
    padding-top: 6px;
    line-height: 1.45;
  }
  .photo-meta-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    margin-bottom: 3px;
  }

  /* Notes & Directives */
  .note-item {
    border: 1px solid #cbd5e1;
    border-right: 3px solid #0f294a;
    border-radius: 6px;
    padding: 9px 12px;
    margin-bottom: 8px;
    background: #f8fafc;
    font-size: 11px;
    break-inside: avoid;
  }
  .note-head {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
    font-weight: 700;
    color: #0f294a;
  }
  .rec-list {
    margin: 0 0 18px 0;
    padding: 0 20px 0 0;
    font-size: 12px;
    color: #1e293b;
  }
  .rec-list li { margin-bottom: 8px; line-height: 1.6; }

  .directives-box {
    border: 1px solid #93c5fd;
    background: #eff6ff;
    border-radius: 8px;
    padding: 12px 14px;
    margin-bottom: 22px;
    font-size: 12px;
    break-inside: avoid;
  }
  .directives-title { font-weight: 800; color: #1e3a8a; margin-bottom: 4px; }

  /* Official Approval & Signoff Table */
  .signoff-grid {
    width: 100%;
    border-collapse: collapse;
    margin-top: 22px;
    break-inside: avoid;
  }
  .signoff-grid th {
    background: #f1f5f9;
    color: #0f294a;
    border: 1px solid #cbd5e1;
    padding: 8px;
    font-size: 12px;
    text-align: center;
    width: 33.33%;
  }
  .signoff-grid td {
    border: 1px solid #cbd5e1;
    padding: 14px 12px;
    text-align: center;
    vertical-align: top;
    font-size: 11px;
    color: #475569;
    height: 92px;
  }
  .sign-line {
    border-bottom: 1px dashed #94a3b8;
    margin: 26px 14px 6px 14px;
  }

  .empty-notice {
    border: 1px dashed #cbd5e1;
    border-radius: 8px;
    padding: 18px;
    text-align: center;
    color: #64748b;
    font-size: 12px;
    background: #f8fafc;
  }

  @media print {
    html, body { background: #ffffff !important; }
    .document-shell { max-width: none !important; margin: 0 !important; padding: 0 !important; }
    .cover-page, .report-section {
      border: none !important;
      box-shadow: none !important;
      border-radius: 0 !important;
      margin-bottom: 0 !important;
      padding: 0 !important;
    }
  }
</style>
</head>
<body>
<div class="document-shell">`);

  // =========================================================================
  // PAGE 1: DEDICATED FORMAL COVER PAGE + DYNAMIC TABLE OF CONTENTS
  // =========================================================================
  if (sections.coverAndHeader) {
    parts.push(`
    <section class="cover-page">
      <div>
        <div class="cover-top-bar">
          <div class="cover-org">
            <span class="cover-org-kicker">مبادرة طلابية تقنية — الإسكان الطلابي</span>
            <span class="cover-org-main">لجنة الابتكار والتطوير التقني</span>
            <span class="cover-org-sub">منصة المتابعة والتقييم الميداني لمرافق الإسكان الطلابي</span>
          </div>
          <div class="cover-logo-box">
            <img src="${logoSrc}" alt="شعار منصة متابعة مرافق الإسكان الطلابي" />
          </div>
        </div>

        <div class="cover-hero">
          <span class="cover-doc-type">تقرير ميداني تقني مرفوع من لجنة الابتكار والتطوير التقني</span>
          <h1 class="cover-title">${escapeHtml(config.customTitle)}</h1>
          <p class="cover-subtitle">
            تقرير تحليلي مُعدّ ومرفوع من قِبل لجنة الابتكار والتطوير التقني لقياس جاهزية المرافق ومتابعة أعمال الصيانة والتشغيل الميداني
          </p>
        </div>

        <table class="meta-grid">
          <tr>
            <td class="meta-label">الرقم المرجعي</td>
            <td class="meta-val mono">${escapeHtml(report.referenceCode)}</td>
            <td class="meta-label">تاريخ الإصدار</td>
            <td class="meta-val mono">${escapeHtml(formatDocDateTime(report.generatedAtIso))}</td>
          </tr>
          <tr>
            <td class="meta-label">فترة قياس الأداء</td>
            <td class="meta-val">${escapeHtml(report.window.labelAr)} (<span class="mono">${escapeHtml(
      report.window.rangeText
    )}</span>)</td>
            <td class="meta-label">النطاق المشمول</td>
            <td class="meta-val">${escapeHtml(scopeLabel)}</td>
          </tr>
          <tr>
            <td class="meta-label">جهة الإعداد والرفع</td>
            <td class="meta-val">${escapeHtml(preparedBy)}</td>
            <td class="meta-label">تصنيف التقرير</td>
            <td class="meta-val">تقرير فني وميداني مرفوع للمتابعة</td>
          </tr>
        </table>

        ${
          activeTocItems.length > 0
            ? `<div class="toc-box">
                <div class="toc-title">فهرس محتويات التقرير</div>
                <ul class="toc-list">
                  ${activeTocItems
                    .map(
                      (item, i) =>
                        `<li class="toc-item"><span class="toc-ord">${
                          ARABIC_ORDINALS[i] || `${i + 1}`
                        }:</span><span>${escapeHtml(item.title)}</span></li>`
                    )
                    .join('')}
                </ul>
              </div>`
            : ''
        }
      </div>

      <div class="cover-footer">
        <span>إعداد وتطوير: لجنة الابتكار والتطوير التقني — مبادرة طلابية لخدمة الإسكان الطلابي</span>
        <span class="mono">${escapeHtml(report.referenceCode)} • ${escapeHtml(
      formatDocDate(report.generatedAtIso)
    )}</span>
      </div>
    </section>`);
  }

  // =========================================================================
  // SECTION 1: EXECUTIVE KPI SUMMARY + VISUAL CHARTS
  // =========================================================================
  if (sections.executiveKpis) {
    const k = report.kpis;
    const healthyBuildings = report.buildingRows.filter(
      (b) => b.healthScore !== null && b.healthScore >= 80
    ).length;
    const warningBuildings = report.buildingRows.filter(
      (b) => b.healthScore !== null && b.healthScore >= 50 && b.healthScore < 80
    ).length;
    const criticalBuildings = report.buildingRows.filter(
      (b) => b.healthScore !== null && b.healthScore < 50
    ).length;
    const uninspectedBuildings = report.buildingRows.filter((b) => b.healthScore === null).length;

    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'الملخص التنفيذي ومؤشرات الأداء العامة',
        `ملخص الأداء للفترة: ${report.window.labelAr} (${report.window.rangeText})`
      )}

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">المرافق المشمولة</div>
          <div class="kpi-value">${k.totalMatchedFixtures}</div>
          <div class="kpi-sub">نطاق ${report.scopedBuildingIds.length} مبنى</div>
        </div>
        <div class="kpi-card kpi-good">
          <div class="kpi-label">مؤشر السلامة والجاهزية</div>
          <div class="kpi-value">${k.overallHealthScore !== null ? `${k.overallHealthScore}%` : '—'}</div>
          <div class="kpi-sub">تغطية المسح: ${k.scanCoveragePct}%</div>
        </div>
        <div class="kpi-card kpi-critical">
          <div class="kpi-label">مرافق معطلة / خارج الخدمة</div>
          <div class="kpi-value">${k.brokenCount}</div>
          <div class="kpi-sub">أولوية معالجة فورية</div>
        </div>
        <div class="kpi-card kpi-warning">
          <div class="kpi-label">مرافق تحتاج صيانة أو نظافة</div>
          <div class="kpi-value">${k.needsMaintenanceCount}</div>
          <div class="kpi-sub">بلاغات نشطة قيد المتابعة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">الفحوصات الميدانية المنفذة</div>
          <div class="kpi-value">${k.periodInspectionsCount}</div>
          ${
            k.previousDelta
              ? `<div class="kpi-sub">مقارنة بالفترة السابقة: ${
                  k.previousDelta.inspectionsDelta >= 0 ? '+' : ''
                }${k.previousDelta.inspectionsDelta}</div>`
              : '<div class="kpi-sub">خلال الفترة المحددة</div>'
          }
        </div>
        <div class="kpi-card">
          <div class="kpi-label">البلاغات المسجلة في ماكسمو</div>
          <div class="kpi-value">${k.periodMaximoRegisteredCount}</div>
          <div class="kpi-sub">بانتظار اعتماد الرائد: ${k.pendingLeaderApprovalCount}</div>
        </div>
        <div class="kpi-card kpi-good">
          <div class="kpi-label">البلاغات المغلقة من الصيانة</div>
          <div class="kpi-value">${k.periodMaintenanceClosedCount}</div>
          ${
            k.previousDelta
              ? `<div class="kpi-sub">مقارنة بالفترة السابقة: ${
                  k.previousDelta.closedDelta >= 0 ? '+' : ''
                }${k.previousDelta.closedDelta}</div>`
              : `<div class="kpi-sub">نسبة الإغلاق: ${k.closureRatePct}%</div>`
          }
        </div>
        <div class="kpi-card">
          <div class="kpi-label">البلاغات المعتمدة ميدانياً</div>
          <div class="kpi-value">${k.periodLeaderVerifiedCount}</div>
          <div class="kpi-sub">إعادة الفتح: ${k.periodReopenedCount}</div>
        </div>
      </div>

      ${renderStatusDistributionChart(k.operationalCount, k.needsMaintenanceCount, k.brokenCount)}

      <div class="chart-card">
        <div class="chart-title">تصنيف جاهزية المباني المشمولة (${report.buildingRows.length} مبنى)</div>
        <div class="kpi-grid" style="margin-bottom:0;">
          <div class="kpi-card kpi-good">
            <div class="kpi-label">ممتاز (80% – 100%)</div>
            <div class="kpi-value">${healthyBuildings}</div>
          </div>
          <div class="kpi-card kpi-warning">
            <div class="kpi-label">متوسط (50% – 79%)</div>
            <div class="kpi-value">${warningBuildings}</div>
          </div>
          <div class="kpi-card kpi-critical">
            <div class="kpi-label">حرج (أقل من 50%)</div>
            <div class="kpi-value">${criticalBuildings}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">لم يُفحص بعد</div>
            <div class="kpi-value">${uninspectedBuildings}</div>
          </div>
        </div>
      </div>
    </section>`);
  }

  // =========================================================================
  // SECTION 2: BUILDINGS PERFORMANCE MATRIX
  // =========================================================================
  if (sections.buildingsPerformance) {
    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'تقييم جاهزية وأداء المباني السكنية',
        `بيان تفصيلي لـ ${formatArabicCount(
          report.buildingRows.length,
          'مبنى',
          'مبنيين',
          'مبانٍ',
          'مبنى'
        )} ضمن النطاق المختار`
      )}

      <table class="data-table">
        <thead>
          <tr>
            <th>المبنى</th>
            <th>تغطية المسح</th>
            <th>مؤشر السلامة</th>
            <th>إجمالي الأعطال</th>
            <th>معطل</th>
            <th>يحتاج صيانة</th>
            <th>فحوصات الفترة</th>
            <th>المنجز</th>
            <th>بانتظار الرائد</th>
            <th>بلاغات متأخرة</th>
          </tr>
        </thead>
        <tbody>
          ${report.buildingRows
            .map(
              (b) => `<tr>
                <td class="bold">${escapeHtml(b.nameAr)} (<span class="mono">${escapeHtml(
                b.buildingId
              )}</span>)</td>
                <td class="mono">${b.scanPct}% (${b.scannedFacilities}/${b.requiredFacilities})</td>
                <td class="mono ${getHealthColorClass(b.healthScore)}">${
                b.healthScore !== null ? `${b.healthScore}%` : 'غير مفحوص'
              }</td>
                <td class="mono bold">${b.activeIssues}</td>
                <td class="mono text-critical">${b.brokenCount}</td>
                <td class="mono text-warning">${b.needsMaintenanceCount}</td>
                <td class="mono">${b.periodInspections}</td>
                <td class="mono text-good">${b.periodClosed}</td>
                <td class="mono">${b.pendingApproval}</td>
                <td class="mono ${b.overdueCount > 0 ? 'text-critical' : 'text-muted'}">${
                b.overdueCount
              }</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </section>`);
  }

  // =========================================================================
  // SECTION 3: DEFECTS & TECHNICAL DEPARTMENTS ANALYTICS
  // =========================================================================
  if (sections.defectsAnalytics) {
    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'التحليل الفني للأعطال والتخصصات',
        'توزيع البلاغات والأعطال حسب الأقسام الفنية وأنواع المرافق والأعطال الأكثر تكراراً'
      )}

      ${renderDepartmentBarChart(report)}

      <div class="sub-block-title">توزيع الأعطال حسب الأقسام الفنية</div>
      ${
        report.departmentBreakdown.length === 0
          ? '<div class="empty-notice">لا توجد أعطال مسجلة ضمن الفترة والنطاق المختار.</div>'
          : `<table class="data-table">
              <thead>
                <tr>
                  <th>القسم الفني</th>
                  <th>إجمالي الأعطال</th>
                  <th>معطل</th>
                  <th>يحتاج صيانة</th>
                  <th>بلاغات مفتوحة</th>
                  <th>بلاغات مغلقة</th>
                  <th>النسبة</th>
                </tr>
              </thead>
              <tbody>
                ${report.departmentBreakdown
                  .map(
                    (d) => `<tr>
                      <td class="bold">${escapeHtml(d.nameAr)}</td>
                      <td class="mono bold">${d.totalCount}</td>
                      <td class="mono text-critical">${d.brokenCount}</td>
                      <td class="mono text-warning">${d.needsMaintenanceCount}</td>
                      <td class="mono">${d.openTicketsCount}</td>
                      <td class="mono text-good">${d.closedCount}</td>
                      <td class="mono bold">${d.sharePct}%</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
      }

      ${
        report.topDefects.length > 0
          ? `<div class="sub-block-title">الأعطال المرصودة مرتبة حسب التكرار (${report.topDefects.length})</div>
             <table class="data-table">
               <thead>
                 <tr>
                   <th>م</th>
                   <th>وصف العطل</th>
                   <th>القسم المختص</th>
                   <th>عدد التكرارات</th>
                   <th>النسبة المئوية</th>
                 </tr>
               </thead>
               <tbody>
                 ${report.topDefects
                   .map(
                     (def, idx) => `<tr>
                       <td class="mono">${idx + 1}</td>
                       <td class="bold">${escapeHtml(def.labelAr)}</td>
                       <td>${escapeHtml(def.departmentAr)}</td>
                       <td class="mono bold">${def.count}</td>
                       <td class="mono">${def.sharePct}%</td>
                     </tr>`
                   )
                   .join('')}
               </tbody>
             </table>`
          : ''
      }
    </section>`);
  }

  // =========================================================================
  // SECTION 4: MAINTENANCE, MAXIMO & RESPONSE TIME PERFORMANCE
  // =========================================================================
  if (sections.maintenanceSla) {
    const s = report.slaSummary;
    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'كفاءة الصيانة وماكسمو وزمن الاستجابة',
        `قياس سرعة المعالجة وجودة التنفيذ مع رصد البلاغات المتجاوزة لمدة ${formatArabicDays(
          s.overdueThresholdDays
        )}`
      )}

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">متوسط زمن التسجيل في ماكسمو</div>
          <div class="kpi-value" style="font-size:17px;">${escapeHtml(
            formatArabicHours(s.avgTimeToMaximoHours)
          )}</div>
        </div>
        <div class="kpi-card kpi-good">
          <div class="kpi-label">متوسط زمن إغلاق الصيانة</div>
          <div class="kpi-value" style="font-size:17px;">${escapeHtml(
            formatArabicHours(s.avgTimeToClosureHours)
          )}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">متوسط تقييم جودة التنفيذ</div>
          <div class="kpi-value">${
            s.avgServiceRating !== null ? `${s.avgServiceRating} / 5` : '—'
          }</div>
          <div class="kpi-sub">${formatArabicCount(
            s.ratedTicketsCount,
            'تقييم',
            'تقييمان',
            'تقييمات',
            'تقييماً'
          )}</div>
        </div>
        <div class="kpi-card ${s.overdueItems.length > 0 ? 'kpi-critical' : 'kpi-good'}">
          <div class="kpi-label">البلاغات المتجاوزة للمدة المستهدفة</div>
          <div class="kpi-value">${s.overdueItems.length}</div>
          <div class="kpi-sub">معاد الفتح: ${s.reopenedTicketsCount}</div>
        </div>
      </div>

      <div class="sub-block-title">توزيع تذاكر الصيانة حسب المرحلة التشغيلية</div>
      <table class="data-table">
        <thead>
          <tr>
            <th>بانتظار التسجيل في ماكسمو</th>
            <th>جاري التنفيذ (ماكسمو)</th>
            <th>مغلق — بانتظار اعتماد الرائد</th>
            <th>معاد الفتح للمراجعة</th>
            <th>مغلق ومعتمد نهائياً</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono bold">${s.ticketCounts.open}</td>
            <td class="mono bold">${s.ticketCounts.in_progress}</td>
            <td class="mono bold">${s.ticketCounts.pending_evaluation}</td>
            <td class="mono text-critical">${s.ticketCounts.reopened}</td>
            <td class="mono text-good">${s.ticketCounts.verified_closed}</td>
          </tr>
        </tbody>
      </table>

      ${
        s.overdueItems.length > 0
          ? `<div class="sub-block-title">بيان البلاغات المتأخرة (${s.overdueItems.length})</div>
             <table class="data-table">
               <thead>
                 <tr>
                   <th>المعرف</th>
                   <th>الموقع</th>
                   <th>المرفق</th>
                   <th>القسم المختص</th>
                   <th>رقم ماكسمو</th>
                   <th>مدة التأخير</th>
                 </tr>
               </thead>
               <tbody>
                 ${s.overdueItems
                   .map(
                     (item) => `<tr>
                       <td class="mono bold">${escapeHtml(item.id)}</td>
                       <td>${escapeHtml(item.buildingNameAr)} — ${escapeHtml(
                       item.zoneNameAr
                     )} — الدور ${item.floor}</td>
                       <td class="bold">${escapeHtml(item.fixtureNameAr)}</td>
                       <td>${escapeHtml(item.departmentNameAr)}</td>
                       <td class="mono">${escapeHtml(item.maximoNumber || '—')}</td>
                       <td class="text-critical">${escapeHtml(formatArabicDays(item.ageDays))}</td>
                     </tr>`
                   )
                   .join('')}
               </tbody>
             </table>`
          : '<div class="empty-notice">لا توجد بلاغات متأخرة تتجاوز المدة المستهدفة حالياً.</div>'
      }
    </section>`);
  }

  // =========================================================================
  // SECTION 5: BUILDING LEADERS COMPLIANCE
  // =========================================================================
  if (sections.leadersPerformance) {
    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'متابعة والتزام رواد المباني السكنية',
        'نسب المسح الميداني والنشاط خلال الفترة وجودة التوثيق المصور واعتماد الإغلاقات'
      )}

      <table class="data-table">
        <thead>
          <tr>
            <th>المبنى</th>
            <th>رائد المبنى</th>
            <th>نسبة تغطية المسح</th>
            <th>الفحوصات في الفترة</th>
            <th>الإغلاقات المعتمدة</th>
            <th>بانتظار الاعتماد</th>
            <th>نسبة التوثيق المصور</th>
          </tr>
        </thead>
        <tbody>
          ${report.leaderRows
            .map(
              (l) => `<tr>
                <td class="bold">${escapeHtml(l.buildingNameAr)} (<span class="mono">${escapeHtml(
                l.buildingId
              )}</span>)</td>
                <td>${escapeHtml(l.leaderName)}</td>
                <td class="mono bold">${l.scanPct}% (${l.scannedFacilities}/${l.requiredFacilities})</td>
                <td class="mono">${l.periodInspections}</td>
                <td class="mono text-good">${l.periodVerifiedClosures}</td>
                <td class="mono">${l.pendingApprovalCount}</td>
                <td class="mono bold">${l.photoDocumentationPct}%</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </section>`);
  }

  // =========================================================================
  // SECTION 6: DETAILED REGISTRY OF FACILITIES & TICKETS
  // =========================================================================
  if (sections.fullDetailsTable) {
    const slice = previewLimits?.detailsSlice;
    const rows = slice
      ? report.detailItems.slice(slice.start, slice.end)
      : report.detailItems;

    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'السجل التفصيلي للبلاغات والمرافق',
        `إجمالي السجلات المشمولة: ${formatArabicCount(
          report.detailItems.length,
          'سجل',
          'سجلان',
          'سجلات',
          'سجلاً'
        )}`
      )}

      ${
        rows.length === 0
          ? '<div class="empty-notice">لا توجد سجلات مطابقة لمعايير التصفية والفترة الزمنية المختارة.</div>'
          : `<table class="data-table">
              <thead>
                <tr>
                  <th>معرف المرفق</th>
                  <th>الموقع</th>
                  <th>المرفق</th>
                  <th>الحالة</th>
                  <th>الأعطال المرصودة</th>
                  <th>القسم</th>
                  <th>التذكرة وماكسمو</th>
                  <th>التاريخ والمدة</th>
                </tr>
              </thead>
              <tbody>
                ${rows
                  .map(
                    (item) => `<tr>
                      <td class="mono bold">${escapeHtml(item.id)}</td>
                      <td>${escapeHtml(item.buildingId)} • ${escapeHtml(item.zoneNameAr)} • الدور ${
                      item.floor
                    }</td>
                      <td class="bold">${escapeHtml(item.fixtureNameAr)}</td>
                      <td><span class="${getStatusPillClass(item.status)}">${escapeHtml(
                      item.statusLabelAr
                    )}</span></td>
                      <td>${escapeHtml(item.defectLabelsAr.join('، ') || '—')}</td>
                      <td>${escapeHtml(item.departmentNameAr)}</td>
                      <td>
                        <div>${escapeHtml(item.ticketStatusLabelAr)}</div>
                        ${
                          item.maximoNumber
                            ? `<div class="mono bold" style="color:#1e40af">#${escapeHtml(
                                item.maximoNumber
                              )}</div>`
                            : ''
                        }
                      </td>
                      <td>
                        <div class="mono">${escapeHtml(formatDocDate(item.updatedAt))}</div>
                        ${
                          item.status !== 'operational'
                            ? `<div class="text-muted">${escapeHtml(
                                formatArabicDays(item.ageDays)
                              )}</div>`
                            : ''
                        }
                      </td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>`
      }
    </section>`);
  }

  // =========================================================================
  // SECTION 7: PHOTOGRAPHIC DOCUMENTATION APPENDIX (GROUPED BY BUILDING)
  // =========================================================================
  if (sections.photographicEvidence && config.photoMode !== 'none') {
    const slice = previewLimits?.photosSlice;
    const items = slice
      ? report.photoEvidenceItems.slice(slice.start, slice.end)
      : report.photoEvidenceItems;

    // Group photo items by building for executive clarity
    const groupedByBuilding = new Map<string, { nameAr: string; items: ReportDetailItem[] }>();
    for (const item of items) {
      if (!groupedByBuilding.has(item.buildingId)) {
        groupedByBuilding.set(item.buildingId, { nameAr: item.buildingNameAr, items: [] });
      }
      groupedByBuilding.get(item.buildingId)!.items.push(item);
    }

    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'ملحق التوثيق الميداني المصور',
        `التوثيق المصور للمرافق المشمولة (${formatArabicCount(
          report.photoEvidenceItems.length,
          'مرفق',
          'مرفقان',
          'مرافق',
          'مرفقاً'
        )}) مرتبة حسب المبنى`
      )}

      ${
        items.length === 0
          ? '<div class="empty-notice">لا توجد مرافق مصورة ضمن الفترة والمعايير المختارة.</div>'
          : Array.from(groupedByBuilding.entries())
              .map(
                ([bId, group]) => `
                <div class="photo-building-group">
                  <div class="photo-building-banner">
                    ${escapeHtml(group.nameAr)} (<span class="mono">${escapeHtml(bId)}</span>) — ${formatArabicCount(
                  group.items.length,
                  'مرفق',
                  'مرفقان',
                  'مرافق',
                  'مرفقاً'
                )}
                  </div>
                  <div class="photos-grid">
                    ${group.items
                      .map((item) => {
                        const imgs = collectSafePhotosForDoc(
                          item,
                          mediaMap[item.id],
                          config.photoMode
                        );
                        return `<div class="photo-card">
                          ${
                            imgs.length > 0
                              ? `<div class="photo-imgs">${imgs
                                  .map(
                                    (im) => `<div class="photo-frame">
                                      <img src="${im.url}" alt="${escapeHtml(item.id)}" />
                                      <div class="photo-caption">${escapeHtml(im.label)}</div>
                                    </div>`
                                  )
                                  .join('')}</div>`
                              : `<div class="empty-notice" style="margin-bottom:8px;padding:12px;">بانتظار تحميل صور هذا المرفق</div>`
                          }
                          <div class="photo-meta">
                            <div class="photo-meta-head">
                              <span class="mono bold" style="color:#0f294a">${escapeHtml(
                                item.id
                              )}</span>
                              <span class="${getStatusPillClass(item.status)}">${escapeHtml(
                          item.statusLabelAr
                        )}</span>
                            </div>
                            <div class="bold">${escapeHtml(item.zoneNameAr)} • الدور ${
                          item.floor
                        } — ${escapeHtml(item.fixtureNameAr)}</div>
                            <div class="text-muted">
                              ${escapeHtml(item.defectLabelsAr.join('، ') || 'لا توجد عيوب مسجلة')}
                              ${
                                item.maximoNumber
                                  ? ` • ماكسمو: <span class="mono">#${escapeHtml(
                                      item.maximoNumber
                                    )}</span>`
                                  : ''
                              }
                            </div>
                            <div class="text-muted mono" style="margin-top:2px;">التاريخ: ${escapeHtml(
                              formatDocDate(item.updatedAt)
                            )}</div>
                          </div>
                        </div>`;
                      })
                      .join('')}
                  </div>
                </div>`
              )
              .join('')
      }
    </section>`);
  }

  // =========================================================================
  // SECTION 8: FIELD NOTES & MAINTENANCE REPORTS LOG
  // =========================================================================
  if (sections.fieldNotesLog && report.fieldNotes.length > 0) {
    const slice = previewLimits?.notesSlice;
    const notes = slice ? report.fieldNotes.slice(slice.start, slice.end) : report.fieldNotes;

    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'سجل الملاحظات والتقارير الميدانية',
        `ملاحظات الفحص وتقارير إغلاق الصيانة ومبررات إعادة الفتح (${report.fieldNotes.length})`
      )}

      ${notes
        .map(
          (n) => `<div class="note-item">
            <div class="note-head">
              <span>${escapeHtml(n.kindAr)} — <span class="mono">${escapeHtml(
            n.fixtureId
          )}</span> (${escapeHtml(n.locationAr)})</span>
              <span class="mono text-muted">${escapeHtml(formatDocDateTime(n.timestamp))}</span>
            </div>
            <div>${escapeHtml(n.text)}</div>
          </div>`
        )
        .join('')}
    </section>`);
  }

  // =========================================================================
  // SECTION 9: EXECUTIVE RECOMMENDATIONS & OFFICIAL APPROVAL
  // =========================================================================
  if (sections.recommendationsAndSignoff) {
    parts.push(`${sectionOpenTag()}
      ${renderRunningPageHeader(report, config)}
      ${buildSectionHeading(
        nextOrdinal(),
        'التوصيات التنفيذية والرفع للمتابعة',
        'ملخص التوصيات المستخلصة من مؤشرات الفترة وبيانات الرفع للمراجعة والمتابعة'
      )}

      <ol class="rec-list">
        ${report.recommendations.map((rec) => `<li>${escapeHtml(rec)}</li>`).join('')}
      </ol>

      ${
        config.customAdminNotes.trim()
          ? `<div class="directives-box">
              <div class="directives-title">ملاحظات إضافية من مُعدّ التقرير:</div>
              <div style="white-space:pre-wrap">${escapeHtml(config.customAdminNotes.trim())}</div>
            </div>`
          : ''
      }

      <table class="signoff-grid">
        <thead>
          <tr>
            <th>إعداد ورفع التقرير</th>
            <th>مراجعة وتدقيق البيانات</th>
            <th>مرفوع للاطلاع واتخاذ اللازم</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <div class="bold" style="color:#0f172a">${escapeHtml(preparedBy)}</div>
              <div class="sign-line"></div>
              <div>التوقيع والتاريخ (<span class="mono">${escapeHtml(
                formatDocDate(report.generatedAtIso)
              )}</span>)</div>
            </td>
            <td>
              <div class="bold" style="color:#0f172a">ممثلو رواد المباني / الجودة الميدانية</div>
              <div class="sign-line"></div>
              <div>التوقيع والتاريخ</div>
            </td>
            <td>
              <div class="bold" style="color:#0f172a">الجهة المختصة بالصيانة والتشغيل</div>
              <div class="sign-line"></div>
              <div>الاستلام والملاحظات</div>
            </td>
          </tr>
        </tbody>
      </table>

      <div style="margin-top:16px;padding-top:10px;border-top:1px solid #e2e8f0;text-align:center;font-size:10.5px;color:#64748b;">
        تم تصميم وتطوير هذه المنصة وإصدار هذا التقرير بجهود طلابية من <strong style="color:#0f294a;">لجنة الابتكار والتطوير التقني</strong>.
      </div>
    </section>`);
  }

  parts.push(`</div></body></html>`);
  return parts.join('\n');
}

/**
 * Loads the official logo from ./housing-logo.png once as a Base64 Data URI
 * so both isolated iframe PDF printing and offline HTML/Word exports embed it seamlessly.
 */
let cachedLogoDataUrl: string | null = null;
export async function loadOfficialLogoDataUrl(): Promise<string | undefined> {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return undefined;
  try {
    const res = await fetch('./housing-logo.png');
    if (!res.ok) return undefined;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Logo read failed'));
      reader.readAsDataURL(blob);
    });
    if (dataUrl.startsWith('data:image/')) {
      cachedLogoDataUrl = dataUrl;
      return dataUrl;
    }
  } catch {
    // Fallback to relative path
  }
  return undefined;
}

/**
 * Prints or saves as PDF ONLY the isolated A4 report document via a dedicated hidden iframe.
 * Guarantees ZERO background webpage bleed, ZERO navbar/modal artifacts, decoded images & fonts,
 * and clean institutional PDF filename suggestion.
 */
export async function printIsolatedReportDocument(
  htmlDocument: string,
  suggestedPdfTitle: string
): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const prevTitle = document.title;
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    document.title = prevTitle;
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 300);
  };

  try {
    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    const frameWin = iframe.contentWindow;
    if (!frameDoc || !frameWin) {
      cleanup();
      return;
    }

    frameDoc.open();
    frameDoc.write(htmlDocument);
    frameDoc.close();

    // Wait for fonts & all embedded images inside the isolated iframe to finish decoding
    await new Promise<void>((resolve) => {
      const waitImages = () => {
        const imgs = Array.from(frameDoc.images || []);
        if (imgs.length === 0) {
          resolve();
          return;
        }
        let remaining = imgs.length;
        const doneOne = () => {
          remaining -= 1;
          if (remaining <= 0) resolve();
        };
        for (const img of imgs) {
          if (img.complete) {
            doneOne();
          } else {
            img.addEventListener('load', doneOne, { once: true });
            img.addEventListener('error', doneOne, { once: true });
          }
        }
        // Hard safety timeout so print dialog never hangs indefinitely
        setTimeout(resolve, 3500);
      };

      if (frameDoc.fonts && frameDoc.fonts.ready) {
        frameDoc.fonts.ready.then(waitImages).catch(waitImages);
      } else {
        setTimeout(waitImages, 150);
      }
    });

    document.title = suggestedPdfTitle;
    frameWin.addEventListener('afterprint', cleanup, { once: true });
    frameWin.focus();
    frameWin.print();

    // Fallback cleanup in case browser does not emit afterprint on iframe
    setTimeout(cleanup, 60000);
  } catch (err) {
    cleanup();
    throw err;
  }
}
