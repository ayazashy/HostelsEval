// ============================================================================
// استوديو التقارير الرسمية القابلة للتخصيص (Institutional A4 Report Studio)
// معاينة A4 مطابقة تماماً للطباعة عبر مستند معزول + تصدير PDF معزول بدون طباعة
// صفحات المنصة + تصدير Word (.doc) + HTML أرشيفي مستقل + Excel (.csv)
// ============================================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BuildingInfo,
  FacilityMediaVaultDoc,
  FixtureEvaluation,
  FixtureStatus,
  MaintenanceTicketStatus,
  ServiceDepartment,
} from '../../types/hostel';
import {
  SERVICE_DEPARTMENTS,
  loadActiveFacilityCategories,
} from '../../config/facilityTemplates';
import { getBuildingStructure } from '../../utils/buildingStructureStore';
import { fetchFacilityMediaBatch } from '../../services/firestoreService';
import {
  ComprehensiveReportData,
  REPORT_PRESETS,
  ReportConfig,
  ReportPeriodPreset,
  ReportPhotoMode,
  ReportPresetId,
  ReportSectionsConfig,
  ReportSortOrder,
  buildComprehensiveReport,
  buildReportCsv,
  createDefaultReportConfig,
} from '../../utils/reportEngine';
import {
  buildInstitutionalReportDocument,
  loadOfficialLogoDataUrl,
  printIsolatedReportDocument,
} from '../../utils/reportDocumentBuilder';
import {
  AlertTriangle,
  Calendar,
  Camera,
  Eye,
  EyeOff,
  FileCode2,
  FileDown,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Loader2,
  Printer,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';

interface OfficialReportModalProps {
  buildings: BuildingInfo[];
  allEvaluations: FixtureEvaluation[];
  scopedBuildingId?: string;
  onClose: () => void;
}

const PERIOD_OPTIONS: Array<{ id: ReportPeriodPreset; labelAr: string }> = [
  { id: 'today', labelAr: 'اليوم' },
  { id: 'last_7_days', labelAr: 'آخر 7 أيام' },
  { id: 'last_14_days', labelAr: 'آخر 14 يوماً' },
  { id: 'last_30_days', labelAr: 'آخر 30 يوماً' },
  { id: 'this_month', labelAr: 'الشهر الحالي' },
  { id: 'last_month', labelAr: 'الشهر الماضي' },
  { id: 'semester', labelAr: 'الفصل الدراسي' },
  { id: 'all', labelAr: 'جميع السجلات' },
  { id: 'custom', labelAr: 'فترة مخصصة' },
];

const SECTION_LABELS: Array<{ key: keyof ReportSectionsConfig; labelAr: string }> = [
  { key: 'coverAndHeader', labelAr: 'صفحة الغلاف الرسمية وفهرس المحتويات' },
  { key: 'executiveKpis', labelAr: 'الملخص التنفيذي ومؤشرات الأداء والرسوم البيانية' },
  { key: 'buildingsPerformance', labelAr: 'جدول تقييم جاهزية وأداء المباني السكنية' },
  { key: 'defectsAnalytics', labelAr: 'التحليل الفني للأعطال والتخصصات والأكثر تكراراً' },
  { key: 'maintenanceSla', labelAr: 'كفاءة الصيانة وماكسمو وزمن الاستجابة والمتأخرات' },
  { key: 'leadersPerformance', labelAr: 'متابعة والتزام رواد المباني السكنية' },
  { key: 'fullDetailsTable', labelAr: 'السجل التفصيلي للبلاغات والمرافق' },
  { key: 'photographicEvidence', labelAr: 'ملحق التوثيق الميداني المصور (مرتب حسب المبنى)' },
  { key: 'fieldNotesLog', labelAr: 'سجل الملاحظات والتقارير الميدانية' },
  { key: 'recommendationsAndSignoff', labelAr: 'التوصيات التنفيذية وجدول الاعتماد الرسمي' },
];

export const OfficialReportModal: React.FC<OfficialReportModalProps> = ({
  buildings,
  allEvaluations,
  scopedBuildingId,
  onClose,
}) => {
  const [config, setConfig] = useState<ReportConfig>(() =>
    createDefaultReportConfig(scopedBuildingId)
  );
  // Opens on customize first so heavy tables/photos never freeze the browser on open
  const [studioTab, setStudioTab] = useState<'customize' | 'preview'>('customize');
  const [mediaMap, setMediaMap] = useState<Record<string, FacilityMediaVaultDoc>>({});
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [isPreparingExport, setIsPreparingExport] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<{ loaded: number; total: number }>({
    loaded: 0,
    total: 0,
  });
  const [detailsPage, setDetailsPage] = useState(1);
  const [photosPage, setPhotosPage] = useState(1);
  const [notesPage, setNotesPage] = useState(1);
  const cancelMediaSignalRef = useRef<{ cancelled: boolean }>({ cancelled: false });

  useEffect(() => {
    let active = true;
    loadOfficialLogoDataUrl()
      .then((url) => {
        if (active && url) setLogoDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      cancelMediaSignalRef.current.cancelled = true;
    };
  }, []);

  const visibleBuildings = useMemo(
    () =>
      scopedBuildingId
        ? buildings.filter((b) => b.id.toUpperCase() === scopedBuildingId.toUpperCase())
        : buildings,
    [buildings, scopedBuildingId]
  );

  const structuresByBuilding = useMemo(() => {
    const map: Record<string, ReturnType<typeof getBuildingStructure>> = {};
    for (const b of visibleBuildings) {
      map[b.id.toUpperCase()] = getBuildingStructure(b.id);
    }
    return map;
  }, [visibleBuildings]);

  const activeCategories = useMemo(() => loadActiveFacilityCategories(), []);

  const report: ComprehensiveReportData = useMemo(
    () =>
      buildComprehensiveReport({
        buildings: visibleBuildings,
        evaluations: allEvaluations,
        config,
        structuresByBuilding,
        categories: activeCategories,
      }),
    [visibleBuildings, allEvaluations, config, structuresByBuilding, activeCategories]
  );

  const photoTargetIds = useMemo(
    () => report.photoEvidenceItems.map((item) => item.id),
    [report.photoEvidenceItems]
  );

  const missingIds = useMemo(() => {
    if (!config.sections.photographicEvidence || config.photoMode === 'none') return [];
    return photoTargetIds.filter((id) => !mediaMap[id]);
  }, [config.sections.photographicEvidence, config.photoMode, photoTargetIds, mediaMap]);
  const missingPhotoCount = missingIds.length;

  const loadAllMissingPhotos = useCallback(async (): Promise<Record<string, FacilityMediaVaultDoc>> => {
    if (missingIds.length === 0) return mediaMap;

    const signal = { cancelled: false };
    cancelMediaSignalRef.current = signal;
    setIsLoadingMedia(true);
    setMediaProgress({ loaded: 0, total: missingIds.length });
    try {
      const fetched = await fetchFacilityMediaBatch(
        missingIds,
        (loaded, total) => {
          if (!signal.cancelled) {
            setMediaProgress({ loaded, total });
          }
        },
        signal
      );
      const merged = { ...mediaMap, ...fetched };
      setMediaMap(merged);
      return merged;
    } finally {
      setIsLoadingMedia(false);
    }
  }, [missingIds, mediaMap]);

  const handleCancelMediaLoad = () => {
    cancelMediaSignalRef.current.cancelled = true;
    setIsLoadingMedia(false);
  };

  const DETAILS_PAGE_SIZE = 50;
  const PHOTOS_PAGE_SIZE = 24;
  const NOTES_PAGE_SIZE = 50;

  const totalDetailsPages = Math.max(1, Math.ceil(report.detailItems.length / DETAILS_PAGE_SIZE));
  const safeDetailsPage = Math.min(detailsPage, totalDetailsPages);
  const totalPhotosPages = Math.max(1, Math.ceil(report.photoEvidenceItems.length / PHOTOS_PAGE_SIZE));
  const safePhotosPage = Math.min(photosPage, totalPhotosPages);
  const totalNotesPages = Math.max(1, Math.ceil(report.fieldNotes.length / NOTES_PAGE_SIZE));
  const safeNotesPage = Math.min(notesPage, totalNotesPages);

  const baseHref = typeof window !== 'undefined' ? window.location.href : undefined;

  // Isolated WYSIWYG A4 preview HTML (paginated on screen for instant 60fps rendering)
  const previewDocumentHtml = useMemo(() => {
    if (studioTab !== 'preview') return '';
    return buildInstitutionalReportDocument(report, config, mediaMap, {
      logoDataUrl,
      baseHref,
      isScreenPreview: true,
      previewLimits: {
        detailsSlice: {
          start: (safeDetailsPage - 1) * DETAILS_PAGE_SIZE,
          end: safeDetailsPage * DETAILS_PAGE_SIZE,
        },
        photosSlice: {
          start: (safePhotosPage - 1) * PHOTOS_PAGE_SIZE,
          end: safePhotosPage * PHOTOS_PAGE_SIZE,
        },
        notesSlice: {
          start: (safeNotesPage - 1) * NOTES_PAGE_SIZE,
          end: safeNotesPage * NOTES_PAGE_SIZE,
        },
      },
    });
  }, [
    studioTab,
    report,
    config,
    mediaMap,
    logoDataUrl,
    baseHref,
    safeDetailsPage,
    safePhotosPage,
    safeNotesPage,
  ]);

  const isHeavyReport =
    (config.sections.fullDetailsTable && report.detailItems.length > 400) ||
    (config.sections.photographicEvidence &&
      config.photoMode !== 'none' &&
      report.photoEvidenceItems.length > 50);

  const applyPreset = (presetId: Exclude<ReportPresetId, 'custom'>) => {
    const preset = REPORT_PRESETS[presetId];
    setConfig((prev) => ({
      ...prev,
      presetId,
      photoMode: preset.photoMode,
      sections: { ...preset.sections },
    }));
  };

  const toggleSection = (key: keyof ReportSectionsConfig) => {
    setConfig((prev) => ({
      ...prev,
      presetId: 'custom',
      sections: {
        ...prev.sections,
        [key]: !prev.sections[key],
      },
    }));
  };

  const toggleBuildingId = (bId: string) => {
    if (scopedBuildingId) return;
    const upper = bId.toUpperCase();
    setConfig((prev) => {
      const exists = prev.buildingIds.includes(upper);
      return {
        ...prev,
        buildingIds: exists
          ? prev.buildingIds.filter((x) => x !== upper)
          : [...prev.buildingIds, upper],
      };
    });
  };

  const toggleDepartment = (dept: ServiceDepartment) => {
    setConfig((prev) => ({
      ...prev,
      departments: prev.departments.includes(dept)
        ? prev.departments.filter((d) => d !== dept)
        : [...prev.departments, dept],
    }));
  };

  const toggleStatus = (status: FixtureStatus) => {
    setConfig((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(status)
        ? prev.statuses.filter((s) => s !== status)
        : [...prev.statuses, status],
    }));
  };

  const toggleTicketStatus = (ts: MaintenanceTicketStatus | 'no_ticket') => {
    setConfig((prev) => ({
      ...prev,
      ticketStatuses: prev.ticketStatuses.includes(ts)
        ? prev.ticketStatuses.filter((x) => x !== ts)
        : [...prev.ticketStatuses, ts],
    }));
  };

  const ensureFullExportAssets = async (): Promise<{
    activeMedia: Record<string, FacilityMediaVaultDoc>;
    resolvedLogo: string | undefined;
    cancelled: boolean;
  }> => {
    let activeMedia = mediaMap;
    if (config.sections.photographicEvidence && config.photoMode !== 'none' && missingPhotoCount > 0) {
      activeMedia = await loadAllMissingPhotos();
      if (cancelMediaSignalRef.current.cancelled) {
        return { activeMedia, resolvedLogo: logoDataUrl, cancelled: true };
      }
    }
    const resolvedLogo = logoDataUrl || (await loadOfficialLogoDataUrl());
    if (resolvedLogo && !logoDataUrl) setLogoDataUrl(resolvedLogo);
    return { activeMedia, resolvedLogo, cancelled: false };
  };

  // Isolated A4 Vector PDF / Official Print (ZERO webpage bleed)
  const handleExportPdfPrint = async () => {
    setIsPreparingExport(true);
    try {
      const { activeMedia, resolvedLogo, cancelled } = await ensureFullExportAssets();
      if (cancelled) return;
      const fullHtml = buildInstitutionalReportDocument(report, config, activeMedia, {
        logoDataUrl: resolvedLogo,
        baseHref,
        isScreenPreview: false,
      });
      await printIsolatedReportDocument(
        fullHtml,
        `${config.customTitle} - ${report.referenceCode}`
      );
    } finally {
      setIsPreparingExport(false);
    }
  };

  // Direct Microsoft Word (.doc) Export with RTL A4 formatting & embedded photos
  const handleExportWordDoc = async () => {
    setIsPreparingExport(true);
    try {
      const { activeMedia, resolvedLogo, cancelled } = await ensureFullExportAssets();
      if (cancelled) return;
      const wordHtml = buildInstitutionalReportDocument(report, config, activeMedia, {
        logoDataUrl: resolvedLogo,
        isScreenPreview: false,
        forWordExport: true,
      });
      const blob = new Blob([`\uFEFF${wordHtml}`], {
        type: 'application/msword;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `KSU-Housing-Report-${report.referenceCode}.doc`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsPreparingExport(false);
    }
  };

  // Offline Archival HTML Export (100% self-contained with embedded logo & photos)
  const handleExportHtml = async () => {
    setIsPreparingExport(true);
    try {
      const { activeMedia, resolvedLogo, cancelled } = await ensureFullExportAssets();
      if (cancelled) return;
      const fullHtml = buildInstitutionalReportDocument(report, config, activeMedia, {
        logoDataUrl: resolvedLogo,
        isScreenPreview: false,
      });
      const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `KSU-Housing-Report-${report.referenceCode}.html`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsPreparingExport(false);
    }
  };

  // Sanitized Excel / CSV Export
  const handleExportCsv = () => {
    const csv = buildReportCsv(report);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KSU-Housing-Data-${report.referenceCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const busy = isLoadingMedia || isPreparingExport;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 w-full max-w-7xl rounded-2xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Top Studio Toolbar */}
        <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                استوديو التقارير الرسمية القابلة للتخصيص
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                <span className="font-bold text-blue-700">
                  {report.window.labelAr} ({report.window.rangeText})
                </span>
                <span>•</span>
                <span>{report.scopedBuildingIds.length} مبنى</span>
                <span>•</span>
                <span>{report.detailItems.length} سجل مطابق</span>
                {config.sections.photographicEvidence && config.photoMode !== 'none' && (
                  <>
                    <span>•</span>
                    <span className="text-emerald-700 font-bold">
                      {report.photoEvidenceItems.length} مرفق مصور
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Switch Customize vs Preview */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setStudioTab('customize')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  studioTab === 'customize'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>إعداد التقرير</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDetailsPage(1);
                  setPhotosPage(1);
                  setNotesPage(1);
                  setStudioTab('preview');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  studioTab === 'preview'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>معاينة A4</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={busy}
              className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-xl transition flex items-center gap-1.5"
              title="تصدير البيانات الجدولية بصيغة Excel CSV"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={handleExportWordDoc}
              disabled={busy}
              className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-xl transition flex items-center gap-1.5"
              title="تحميل مستند Word رسمي قابل للتحرير والتوقيع"
            >
              <FileDown className="w-3.5 h-3.5 text-blue-700" />
              <span>Word (.doc)</span>
            </button>

            <button
              type="button"
              onClick={handleExportHtml}
              disabled={busy}
              className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-xl transition flex items-center gap-1.5"
              title="حفظ نسخة HTML أرشيفية مستقلة مع كافة الصور"
            >
              <FileCode2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>HTML أرشيفي</span>
            </button>

            <button
              type="button"
              onClick={handleExportPdfPrint}
              disabled={busy}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-sm"
              title="تصدير مستند A4 رسمي معزول للطباعة أو الحفظ كـ PDF"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>تصدير PDF / طباعة رسمية</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 rounded-xl bg-slate-100 hover:bg-slate-200 transition"
              title="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Batch Media Progress Banner */}
        {isLoadingMedia && (
          <div className="px-4 py-2.5 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-900">
            <div className="flex items-center gap-2 font-bold">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>
                جاري تجهيز الصور والمرفقات الميدانية ({mediaProgress.loaded} من{' '}
                {mediaProgress.total})...
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-36 h-2 rounded-full bg-blue-200 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all"
                  style={{
                    width: `${
                      mediaProgress.total > 0
                        ? Math.round((mediaProgress.loaded / mediaProgress.total) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <button
                type="button"
                onClick={handleCancelMediaLoad}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 text-[11px] font-bold hover:bg-rose-50"
              >
                إيقاف التحميل
              </button>
            </div>
          </div>
        )}

        {/* Studio Body */}
        {studioTab === 'customize' ? (
          <div className="flex-1 overflow-y-auto bg-slate-100/70 p-3 sm:p-6">
            <div className="max-w-5xl mx-auto space-y-5">
              {/* 1. Presets */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600" />
                  <span>1. اختيار قالب التقرير الجاهز</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {(Object.keys(REPORT_PRESETS) as Array<Exclude<ReportPresetId, 'custom'>>).map(
                    (pid) => {
                      const p = REPORT_PRESETS[pid];
                      const active = config.presetId === pid;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => applyPreset(pid)}
                          className={`p-3 rounded-xl border text-right transition flex flex-col gap-1 ${
                            active
                              ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-100'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span className="text-xs font-bold text-slate-900">{p.nameAr}</span>
                          <span className="text-[11px] text-slate-500 leading-snug">{p.descAr}</span>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {/* 2. Date Window */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-indigo-600" />
                  <span>2. تحديد الفترة الزمنية لقياس الأداء</span>
                </h3>

                <div className="flex flex-wrap gap-2">
                  {PERIOD_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({ ...prev, periodPreset: opt.id }))
                      }
                      className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                        config.periodPreset === opt.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {opt.labelAr}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      من تاريخ (للفترة المخصصة):
                    </label>
                    <input
                      type="date"
                      value={config.customStartDate}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          periodPreset: 'custom',
                          customStartDate: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      إلى تاريخ (للفترة المخصصة):
                    </label>
                    <input
                      type="date"
                      value={config.customEndDate}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          periodPreset: 'custom',
                          customEndDate: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                    />
                  </div>
                  <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer text-xs font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={config.comparePreviousPeriod}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          comparePreviousPeriod: e.target.checked,
                        }))
                      }
                    />
                    <span>مقارنة مؤشرات الفترة بالفترة السابقة</span>
                  </label>
                </div>
              </div>

              {/* 3. Scope & Filters */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Filter className="w-4 h-4 text-emerald-600" />
                  <span>3. نطاق المباني والأقسام والحالات</span>
                </h3>

                {!scopedBuildingId && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        المباني المشمولة (
                        {config.buildingIds.length === 0
                          ? `جميع المباني — ${visibleBuildings.length}`
                          : `${config.buildingIds.length} مبنى محدد`}
                        ):
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, buildingIds: [] }))}
                        className="text-[11px] font-bold text-blue-700 hover:underline"
                      >
                        تحديد جميع المباني
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 rounded-xl border border-slate-200 bg-slate-50">
                      {visibleBuildings.map((b) => {
                        const selected = config.buildingIds.includes(b.id.toUpperCase());
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => toggleBuildingId(b.id)}
                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition ${
                              selected
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {b.id}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      الأقسام الفنية (فارغ = الكل):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(SERVICE_DEPARTMENTS) as ServiceDepartment[]).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => toggleDepartment(d)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                            config.departments.includes(d)
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {SERVICE_DEPARTMENTS[d].nameAr}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      حالة المرفق (فارغ = الكل):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ['broken', 'معطل / خارج الخدمة'],
                          ['needs_maintenance', 'يحتاج صيانة أو نظافة'],
                          ['operational', 'سليم'],
                        ] as Array<[FixtureStatus, string]>
                      ).map(([st, lbl]) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => toggleStatus(st)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                            config.statuses.includes(st)
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      مرحلة البلاغ (فارغ = الكل):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ['open', 'بانتظار ماكسمو'],
                          ['in_progress', 'جاري التنفيذ'],
                          ['pending_evaluation', 'بانتظار الرائد'],
                          ['reopened', 'معاد فتحه'],
                          ['verified_closed', 'مغلق ومعتمد'],
                        ] as Array<[MaintenanceTicketStatus, string]>
                      ).map(([ts, lbl]) => (
                        <button
                          key={ts}
                          type="button"
                          onClick={() => toggleTicketStatus(ts)}
                          className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold transition ${
                            config.ticketStatuses.includes(ts)
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      ترتيب السجلات التفصيلية:
                    </label>
                    <select
                      value={config.sortBy}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          sortBy: e.target.value as ReportSortOrder,
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                    >
                      <option value="severity">الأشد خطورة وأهمية أولاً</option>
                      <option value="building">حسب تسلسل المباني والأدوار</option>
                      <option value="oldest_open">الأقدم دون معالجة أولاً</option>
                      <option value="newest">الأحدث تسجيلاً وتحديثاً</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      المدة المستهدفة لمعالجة البلاغ (بالأيام):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={config.slaOverdueDays}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          slaOverdueDays: Math.max(1, Math.min(60, Number(e.target.value) || 3)),
                        }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* 4. Modular Sections & Formal Metadata */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      4. أقسام التقرير (كل قسم يبدأ في صفحة مستقلة)
                    </h3>
                    <div className="flex items-center gap-2 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => applyPreset('executive')}
                        className="text-slate-600 hover:text-slate-900 hover:underline"
                      >
                        الأساسية فقط
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => applyPreset('full_operational')}
                        className="text-blue-700 hover:underline"
                      >
                        تحديد الكل
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {SECTION_LABELS.map((sec) => (
                      <label
                        key={sec.key}
                        className="flex items-center gap-2.5 p-2 rounded-xl border border-slate-100 hover:bg-slate-50 cursor-pointer text-xs font-bold text-slate-800"
                      >
                        <input
                          type="checkbox"
                          checked={config.sections[sec.key]}
                          onChange={() => toggleSection(sec.key)}
                        />
                        <span>{sec.labelAr}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Camera className="w-4 h-4 text-blue-600" />
                    <span>5. التوثيق المصور والهوية الرسمية والإخراج</span>
                  </h3>

                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      نطاق التوثيق المصور:
                    </span>
                    <div className="space-y-1.5">
                      {(
                        [
                          ['all_before_after', 'توثيق كامل قبل وبعد المعالجة'],
                          ['defects_only', 'صور الأعطال الحالية فقط'],
                          ['none', 'بدون صور (تقرير جداول ومؤشرات فقط)'],
                        ] as Array<[ReportPhotoMode, string]>
                      ).map(([mode, lbl]) => (
                        <label
                          key={mode}
                          className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer text-xs font-bold ${
                            config.photoMode === mode
                              ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="photoMode"
                            checked={config.photoMode === mode}
                            onChange={() =>
                              setConfig((prev) => ({
                                ...prev,
                                photoMode: mode,
                                sections: {
                                  ...prev.sections,
                                  photographicEvidence: mode !== 'none',
                                },
                              }))
                            }
                          />
                          <span>{lbl}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        توزيع شبكة الصور:
                      </label>
                      <select
                        value={config.photoColumns}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            photoColumns: Number(e.target.value) === 3 ? 3 : 2,
                          }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                      >
                        <option value={2}>عمودان (حجم واضح)</option>
                        <option value={3}>3 أعمدة (عرض مدمج)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        اتجاه صفحات A4:
                      </label>
                      <select
                        value={config.printOrientation}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            printOrientation:
                              e.target.value === 'landscape' ? 'landscape' : 'portrait',
                          }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
                      >
                        <option value="portrait">عمودي (A4 Portrait)</option>
                        <option value="landscape">أفقي للجداول العريضة (A4 Landscape)</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer text-xs font-bold text-slate-800">
                    <input
                      type="checkbox"
                      checked={config.hideInspectorNames}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          hideInspectorNames: e.target.checked,
                        }))
                      }
                    />
                    {config.hideInspectorNames ? (
                      <EyeOff className="w-4 h-4 text-slate-600" />
                    ) : (
                      <Eye className="w-4 h-4 text-slate-600" />
                    )}
                    <span>إخفاء أسماء الفاحصين والفنيين (للتقارير الخارجية)</span>
                  </label>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      عنوان التقرير الرسمي:
                    </label>
                    <input
                      type="text"
                      value={config.customTitle}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, customTitle: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      جهة الإعداد / اسم المُعِد (تظهر في الغلاف وجدول الاعتماد):
                    </label>
                    <input
                      type="text"
                      value={config.preparedBy || ''}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, preparedBy: e.target.value }))
                      }
                      placeholder="إدارة الإسكان الطلابي — وحدة المتابعة والجودة"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      توجيهات وملاحظات الإدارة (اختياري):
                    </label>
                    <textarea
                      rows={2}
                      value={config.customAdminNotes}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, customAdminNotes: e.target.value }))
                      }
                      placeholder="تظهر في صفحة التوصيات والاعتماد الرسمي..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                </div>
              </div>

              {isHeavyReport && (
                <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block">ملاحظة حول حجم التقرير المختار:</span>
                    <span>
                      التقرير يشمل حالياً {report.detailItems.length} سجلاً و
                      {report.photoEvidenceItems.length} مرفقاً مصوراً. المعاينة مقسّمة تلقائياً
                      لحماية سرعة المتصفح، بينما التصدير (PDF / Word / HTML / Excel) يشمل جميع
                      السجلات المختارة بالكامل.
                    </span>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDetailsPage(1);
                    setPhotosPage(1);
                    setNotesPage(1);
                    setStudioTab('preview');
                  }}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition flex items-center gap-2"
                >
                  <FileText className="w-4 h-4" />
                  <span>معاينة التقرير الرسمي (A4)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPdfPrint}
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition flex items-center gap-2"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Printer className="w-4 h-4" />
                  )}
                  <span>تصدير PDF / طباعة رسمية مباشرة</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* ================= ISOLATED WYSIWYG A4 PREVIEW ================= */
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-200">
            {/* Preview Controls Strip */}
            <div className="px-4 py-2 bg-white border-b border-slate-300 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 text-slate-600">
                <span className="font-bold text-slate-900">
                  معاينة مطابقة تماماً لصفحات الطباعة (A4)
                </span>
                {config.sections.photographicEvidence &&
                  config.photoMode !== 'none' &&
                  missingPhotoCount > 0 &&
                  !isLoadingMedia && (
                    <button
                      type="button"
                      onClick={() => loadAllMissingPhotos()}
                      className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>تحميل صور التقرير للمعاينة ({missingPhotoCount})</span>
                    </button>
                  )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {config.sections.fullDetailsTable && totalDetailsPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">صفحة السجلات:</span>
                    <button
                      type="button"
                      disabled={safeDetailsPage <= 1}
                      onClick={() => setDetailsPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                    >
                      السابق
                    </button>
                    <span className="font-mono font-bold text-[11px]">
                      {safeDetailsPage}/{totalDetailsPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeDetailsPage >= totalDetailsPages}
                      onClick={() => setDetailsPage((p) => Math.min(totalDetailsPages, p + 1))}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                    >
                      التالي
                    </button>
                  </div>
                )}

                {config.sections.photographicEvidence &&
                  config.photoMode !== 'none' &&
                  totalPhotosPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">صفحة الصور:</span>
                      <button
                        type="button"
                        disabled={safePhotosPage <= 1}
                        onClick={() => setPhotosPage((p) => Math.max(1, p - 1))}
                        className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                      >
                        السابق
                      </button>
                      <span className="font-mono font-bold text-[11px]">
                        {safePhotosPage}/{totalPhotosPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePhotosPage >= totalPhotosPages}
                        onClick={() => setPhotosPage((p) => Math.min(totalPhotosPages, p + 1))}
                        className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                      >
                        التالي
                      </button>
                    </div>
                  )}

                {config.sections.fieldNotesLog && totalNotesPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-500">الملاحظات:</span>
                    <button
                      type="button"
                      disabled={safeNotesPage <= 1}
                      onClick={() => setNotesPage((p) => Math.max(1, p - 1))}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                    >
                      السابق
                    </button>
                    <span className="font-mono font-bold text-[11px]">
                      {safeNotesPage}/{totalNotesPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeNotesPage >= totalNotesPages}
                      onClick={() => setNotesPage((p) => Math.min(totalNotesPages, p + 1))}
                      className="px-2 py-0.5 rounded border border-slate-300 bg-slate-50 font-bold disabled:opacity-40"
                    >
                      التالي
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Isolated A4 WYSIWYG Preview Frame */}
            <iframe
              title="معاينة التقرير الرسمي A4"
              srcDoc={previewDocumentHtml}
              className="w-full flex-1 border-0 bg-slate-200"
              style={{ minHeight: '65vh' }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
