// ============================================================================
// استوديو التقارير الشاملة القابلة للتخصيص (Comprehensive Customizable Report Studio)
// يدعم تحديد المدة الزمنية بدقة، الفلترة الكاملة، عرض جميع المباني والمرافق بدون اقتطاع،
// تحميل دفعي تلقائي لجميع صور قبل/بعد الإصلاح، والطباعة/PDF و HTML المستقل و CSV.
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
import { ImageViewerModal, MediaGalleryEntry } from '../Common/ImageViewerModal';
import {
  ComprehensiveReportData,
  REPORT_PRESETS,
  ReportConfig,
  ReportDetailItem,
  ReportPeriodPreset,
  ReportPhotoMode,
  ReportPresetId,
  ReportSectionsConfig,
  ReportSortOrder,
  buildComprehensiveReport,
  buildReportCsv,
  buildStandaloneHtmlReport,
  createDefaultReportConfig,
  extractVaultPhotosForReport,
  formatEnDate,
  formatEnDateTime,
} from '../../utils/reportEngine';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  Clock,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Filter,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Printer,
  ShieldCheck,
  Sliders,
  Wrench,
  X,
  Eye,
  EyeOff,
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
  { id: 'this_month', labelAr: 'هذا الشهر' },
  { id: 'last_month', labelAr: 'الشهر الماضي' },
  { id: 'semester', labelAr: 'الفصل الدراسي' },
  { id: 'all', labelAr: 'جميع السجلات' },
  { id: 'custom', labelAr: 'فترة مخصصة' },
];

const SECTION_LABELS: Array<{ key: keyof ReportSectionsConfig; labelAr: string }> = [
  { key: 'coverAndHeader', labelAr: 'الترويسة الرسمية وبيانات الفترة' },
  { key: 'executiveKpis', labelAr: 'الملخص التنفيذي ومؤشرات الأداء' },
  { key: 'buildingsPerformance', labelAr: 'جدول جميع المباني المشمولة (بدون اختصار)' },
  { key: 'defectsAnalytics', labelAr: 'تحليل الأعطال والأقسام والمرافق المتكررة' },
  { key: 'maintenanceSla', labelAr: 'مؤشرات الصيانة وماكسمو وزمن الإغلاق SLA' },
  { key: 'leadersPerformance', labelAr: 'أداء والتزام رواد المباني في الفترة' },
  { key: 'fullDetailsTable', labelAr: 'الجدول التفصيلي الكامل لجميع المرافق' },
  { key: 'photographicEvidence', labelAr: 'ملحق التوثيق المصور الكامل' },
  { key: 'fieldNotesLog', labelAr: 'سجل الملاحظات الميدانية وأسباب الرفض' },
  { key: 'recommendationsAndSignoff', labelAr: 'التوصيات الذكية وتوقيع الاعتماد' },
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
  // Start in 'customize' so opening the modal is instant and never renders thousands of rows before selection
  const [studioTab, setStudioTab] = useState<'customize' | 'preview'>('customize');
  const [mediaMap, setMediaMap] = useState<Record<string, FacilityMediaVaultDoc>>({});
  const [isLoadingMedia, setIsLoadingMedia] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<{ loaded: number; total: number }>({
    loaded: 0,
    total: 0,
  });
  const [detailsPage, setDetailsPage] = useState(1);
  const [photosPage, setPhotosPage] = useState(1);
  const [notesPage, setNotesPage] = useState(1);
  const [isPrintExpanding, setIsPrintExpanding] = useState(false);
  const cancelMediaSignalRef = useRef<{ cancelled: boolean }>({ cancelled: false });
  const [previewGallery, setPreviewGallery] = useState<{
    items: MediaGalleryEntry[];
    initialIndex: number;
    title: string;
  } | null>(null);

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

  // Restore paginated preview automatically after browser print dialog closes
  useEffect(() => {
    const onAfterPrint = () => setIsPrintExpanding(false);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      cancelMediaSignalRef.current.cancelled = true;
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  const DETAILS_PAGE_SIZE = 50;
  const PHOTOS_PAGE_SIZE = 24;
  const NOTES_PAGE_SIZE = 50;

  const totalDetailsPages = Math.max(1, Math.ceil(report.detailItems.length / DETAILS_PAGE_SIZE));
  const safeDetailsPage = Math.min(detailsPage, totalDetailsPages);
  const visibleDetailItems = isPrintExpanding
    ? report.detailItems
    : report.detailItems.slice(
        (safeDetailsPage - 1) * DETAILS_PAGE_SIZE,
        safeDetailsPage * DETAILS_PAGE_SIZE
      );

  const totalPhotosPages = Math.max(1, Math.ceil(report.photoEvidenceItems.length / PHOTOS_PAGE_SIZE));
  const safePhotosPage = Math.min(photosPage, totalPhotosPages);
  const visiblePhotoItems = isPrintExpanding
    ? report.photoEvidenceItems
    : report.photoEvidenceItems.slice(
        (safePhotosPage - 1) * PHOTOS_PAGE_SIZE,
        safePhotosPage * PHOTOS_PAGE_SIZE
      );

  const totalNotesPages = Math.max(1, Math.ceil(report.fieldNotes.length / NOTES_PAGE_SIZE));
  const safeNotesPage = Math.min(notesPage, totalNotesPages);
  const visibleFieldNotes = isPrintExpanding
    ? report.fieldNotes
    : report.fieldNotes.slice(
        (safeNotesPage - 1) * NOTES_PAGE_SIZE,
        safeNotesPage * NOTES_PAGE_SIZE
      );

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

  const handlePrintPdf = async () => {
    setStudioTab('preview');
    if (config.sections.photographicEvidence && config.photoMode !== 'none' && missingPhotoCount > 0) {
      await loadAllMissingPhotos();
      if (cancelMediaSignalRef.current.cancelled) return;
    }
    setIsPrintExpanding(true);
    setTimeout(() => {
      window.print();
    }, 250);
  };

  const handleExportHtml = async () => {
    let activeMedia = mediaMap;
    if (config.sections.photographicEvidence && config.photoMode !== 'none' && missingPhotoCount > 0) {
      activeMedia = await loadAllMissingPhotos();
      if (cancelMediaSignalRef.current.cancelled) return;
    }
    const html = buildStandaloneHtmlReport(report, config, activeMedia);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hostelseval-report-${report.referenceCode}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const csv = buildReportCsv(report);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hostelseval-data-${report.referenceCode}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openPhotoLightbox = (item: ReportDetailItem, startIdx: number) => {
    const photos = extractVaultPhotosForReport(item, mediaMap[item.id], config.photoMode);
    if (photos.length === 0) return;
    setPreviewGallery({
      items: photos.map((p) => ({ url: p.url, type: 'image', label: p.label })),
      initialIndex: startIdx,
      title: `${item.buildingId} • ${item.zoneNameAr} • ${item.fixtureNameAr} (${item.id})`,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:static print:p-0 print:bg-white print:block"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 w-full max-w-7xl rounded-2xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:shadow-none print:rounded-none">
        {/* Dynamic Print Page Orientation Rule */}
        <style>
          {`@media print { @page { size: A4 ${config.printOrientation}; margin: 11mm; } }`}
        </style>

        {/* Top Studio Toolbar (Hidden in Print) */}
        <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                استوديو التقارير الشاملة القابلة للتخصيص
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 mt-0.5">
                <span className="font-bold text-blue-700">
                  {report.window.labelAr} ({report.window.rangeText})
                </span>
                <span>•</span>
                <span>{report.scopedBuildingIds.length} مبنى</span>
                <span>•</span>
                <span>{report.detailItems.length} مرفقاً مطابقاً</span>
                {config.sections.photographicEvidence && config.photoMode !== 'none' && (
                  <>
                    <span>•</span>
                    <span className="text-emerald-700 font-bold">
                      {report.photoEvidenceItems.length} مرفقاً مصوراً بدون اختصار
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
                <span>تخصيص التقرير</span>
              </button>
              <button
                type="button"
                onClick={() => setStudioTab('preview')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  studioTab === 'preview'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>معاينة التقرير</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-xl transition flex items-center gap-1.5"
              title="تصدير البيانات الكاملة بصيغة Excel CSV"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              <span>Excel / CSV</span>
            </button>

            <button
              type="button"
              onClick={handleExportHtml}
              disabled={isLoadingMedia}
              className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-xl transition flex items-center gap-1.5"
              title="تصدير ملف HTML مستقل يحمل كافة الصور للعرض دون إنترنت"
            >
              <FileCode2 className="w-3.5 h-3.5 text-indigo-600" />
              <span>HTML مستقل بالصور</span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdf}
              disabled={isLoadingMedia}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition flex items-center gap-1.5 shadow-sm"
            >
              {isLoadingMedia ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <span>طباعة / PDF</span>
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
          <div className="px-4 py-2.5 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-900 print:hidden">
            <div className="flex items-center gap-2 font-bold">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              <span>
                جاري تحميل كافة الصور والمرفقات من Supabase ({mediaProgress.loaded} من{' '}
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
        <div className="flex-1 overflow-y-auto bg-slate-100/70 p-3 sm:p-6 print:p-0 print:bg-white print:overflow-visible">
          {studioTab === 'customize' ? (
            <div className="max-w-5xl mx-auto space-y-5 print:hidden">
              {/* 1. Quick Presets */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600" />
                  <span>1. اختيار نمط التقرير الجاهز (أو خصّص يدوياً بالأسفل)</span>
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

              {/* 2. Date Window & Comparison */}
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
                    <span>مقارنة بالفترة المماثلة السابقة</span>
                  </label>
                </div>
              </div>

              {/* 3. Scope & Deep Filters */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Filter className="w-4 h-4 text-emerald-600" />
                  <span>3. نطاق المباني، الأقسام الفنية، والحالات</span>
                </h3>

                {/* Buildings Multi-Select */}
                {!scopedBuildingId && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        المباني المشمولة ({config.buildingIds.length === 0 ? 'جميع المباني - 34' : `${config.buildingIds.length} مبنى محدد`}):
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfig((prev) => ({ ...prev, buildingIds: [] }))}
                        className="text-[11px] font-bold text-blue-700 hover:underline"
                      >
                        تحديد جميع المباني (الكل)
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

                {/* Departments, Statuses, Tickets */}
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
                          ['needs_maintenance', 'يحتاج صيانة'],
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
                      حالة تذكرة الصيانة (فارغ = الكل):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          ['open', 'بانتظار ماكسمو'],
                          ['in_progress', 'جاري التنفيذ'],
                          ['pending_evaluation', 'بانتظار الرائد'],
                          ['reopened', 'معاد فتحه'],
                          ['verified_closed', 'مغلق ومؤكد'],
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

                {/* Sort & SLA Overdue threshold */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      ترتيب جدول المرافق والتفاصيل:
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
                      عتبة اعتبار البلاغ متأخراً (SLA بالأيام):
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

              {/* 4. Modular Sections & Photo / Output Customization */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      4. اختيار أقسام ومحتوى التقرير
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
                    <span>5. التوثيق المصور والطباعة والخصوصية</span>
                  </h3>

                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 block">
                      نطاق تضمين الصور (كامل بدون أي اقتطاع):
                    </span>
                    <div className="space-y-1.5">
                      {(
                        [
                          ['all_before_after', 'جميع صور قبل وبعد الإصلاح كاملة (الكل)'],
                          ['defects_only', 'جميع صور الأعطال الحالية فقط (الكل)'],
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
                        أعمدة شبكة الصور:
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
                        <option value={2}>عمودان (صور كبيرة واضحة)</option>
                        <option value={3}>3 أعمدة (صور مدمجة)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        اتجاه صفحات الطباعة:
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
                        <option value="landscape">أفقي للجداول العريضة (Landscape)</option>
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
                    <span>إخفاء أسماء الفاحصين والفنيين (للتصدير الخارجي)</span>
                  </label>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      عنوان التقرير المخصص:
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
                      ملاحظات / توجيهات إضافية من المشرف (اختياري):
                    </label>
                    <textarea
                      rows={2}
                      value={config.customAdminNotes}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, customAdminNotes: e.target.value }))
                      }
                      placeholder="تظهر هذه الملاحظة في ختام التقرير ضمن قسم الاعتماد..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                </div>
              </div>

              {isHeavyReport && (
                <div className="p-3.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block">تنبيه حجم التقرير المختار:</span>
                    <span>
                      التقرير الحالي يشمل {report.detailItems.length} سجلاً و
                      {report.photoEvidenceItems.length} مرفقاً مصوراً. المعاينة على الشاشة مقسّمة
                      تلقائياً لحماية سرعة المتصفح، بينما الطباعة وملف HTML/CSV تصدر البيانات كاملة
                      100% بدون اقتطاع. لتسريع الطباعة يمكنك تضييق الفترة الزمنية أو اختيار مبانٍ
                      محددة.
                    </span>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setDetailsPage(1);
                    setPhotosPage(1);
                    setNotesPage(1);
                    setStudioTab('preview');
                  }}
                  className="px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition flex items-center gap-2"
                >
                  <FileText className="w-4 h-4" />
                  <span>إنشاء ومعاينة التقرير ({report.detailItems.length} سجل)</span>
                </button>
              </div>
            </div>
          ) : (
            /* ================= FULL PRINTABLE REPORT DOCUMENT ================= */
            <div className="max-w-5xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 shadow-sm space-y-6 text-slate-800 print:max-w-none print:border-0 print:shadow-none print:p-0 print:rounded-none">
              {/* 1. Header & Cover */}
              {config.sections.coverAndHeader && (
                <div className="border-b-2 border-slate-300 pb-5 flex flex-col sm:flex-row justify-between items-start gap-4 break-inside-avoid">
                  <div className="flex items-center gap-4 text-right">
                    <img
                      src="./housing-logo.png"
                      alt="شعار إدارة الإسكان الطلابي - جامعة الملك سعود"
                      className="housing-brand-logo-modal"
                      style={{ height: '48px', width: 'auto', maxWidth: '150px', objectFit: 'contain' }}
                    />
                    <div>
                      <h1 className="text-lg sm:text-2xl font-bold text-slate-900">
                        {config.customTitle}
                      </h1>
                      <p className="text-xs text-slate-600 mt-1 font-medium">
                        جامعة الملك سعود • عمادة شؤون الطلاب • إدارة الإسكان الطلابي
                      </p>
                      <p className="text-xs text-blue-800 font-bold mt-1">
                        الفترة المقاسة: {report.window.labelAr} ({report.window.rangeText}) •
                        النطاق: {report.scopedBuildingIds.length} مبنى
                      </p>
                    </div>
                  </div>

                  <div className="text-left font-mono text-xs text-slate-500 shrink-0">
                    <div>المرجع: {report.referenceCode}</div>
                    <div>الإصدار: {formatEnDateTime(report.generatedAtIso)}</div>
                    <div className="text-[11px] text-emerald-700 font-bold mt-1">
                      تقرير شامل غير مقتطع
                    </div>
                  </div>
                </div>
              )}

              {/* 2. Executive KPIs */}
              {config.sections.executiveKpis && (
                <div className="space-y-3 break-inside-avoid">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <AlertTriangle className="w-4 h-4 text-blue-700" />
                    <span>الملخص التنفيذي ومؤشرات الأداء خلال الفترة</span>
                  </h3>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        المرافق المطابقة
                      </span>
                      <span className="text-2xl font-black text-slate-900 font-mono">
                        {report.kpis.totalMatchedFixtures}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        نسبة السلامة للفترة
                      </span>
                      <span className="text-2xl font-black text-blue-700 font-mono">
                        {report.kpis.overallHealthScore !== null
                          ? `%${report.kpis.overallHealthScore}`
                          : '-'}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50">
                      <span className="text-[11px] text-rose-800 block font-bold">
                        معطل / خارج الخدمة
                      </span>
                      <span className="text-2xl font-black text-rose-700 font-mono">
                        {report.kpis.brokenCount}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50">
                      <span className="text-[11px] text-amber-800 block font-bold">
                        يحتاج صيانة / نظافة
                      </span>
                      <span className="text-2xl font-black text-amber-700 font-mono">
                        {report.kpis.needsMaintenanceCount}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        الفحوصات المنجزة
                      </span>
                      <span className="text-xl font-black text-slate-900 font-mono">
                        {report.kpis.periodInspectionsCount}
                      </span>
                      {report.kpis.previousDelta && (
                        <span className="text-[10px] font-mono text-slate-500 block">
                          مقابل السابقة: {report.kpis.previousDelta.inspectionsDelta >= 0 ? '+' : ''}
                          {report.kpis.previousDelta.inspectionsDelta}
                        </span>
                      )}
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        المسجل في ماكسمو
                      </span>
                      <span className="text-xl font-black text-indigo-700 font-mono">
                        {report.kpis.periodMaximoRegisteredCount}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50">
                      <span className="text-[11px] text-emerald-800 block font-bold">
                        المغلق من الصيانة
                      </span>
                      <span className="text-xl font-black text-emerald-700 font-mono">
                        {report.kpis.periodMaintenanceClosedCount}
                      </span>
                      {report.kpis.previousDelta && (
                        <span className="text-[10px] font-mono text-emerald-700 block">
                          مقابل السابقة: {report.kpis.previousDelta.closedDelta >= 0 ? '+' : ''}
                          {report.kpis.previousDelta.closedDelta}
                        </span>
                      )}
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        نسبة تغطية المسح العام
                      </span>
                      <span className="text-xl font-black text-slate-900 font-mono">
                        %{report.kpis.scanCoveragePct}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 block">
                        {report.kpis.totalScannedFacilities} / {report.kpis.totalRequiredCampusFacilities}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. All Buildings Table (Zero truncation) */}
              {config.sections.buildingsPerformance && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <Building2 className="w-4 h-4 text-blue-700" />
                    <span>
                      أداء جميع المباني المشمولة ({report.buildingRows.length} مبنى — بدون اختصار)
                    </span>
                  </h3>
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-100 text-slate-800 border-b border-slate-200 font-bold">
                        <tr>
                          <th className="p-2.5">المبنى</th>
                          <th className="p-2.5">إنجاز المسح</th>
                          <th className="p-2.5">السلامة</th>
                          <th className="p-2.5">إجمالي الأعطال</th>
                          <th className="p-2.5">معطل</th>
                          <th className="p-2.5">يحتاج صيانة</th>
                          <th className="p-2.5">فحوصات الفترة</th>
                          <th className="p-2.5">المنجز</th>
                          <th className="p-2.5">بانتظار الرائد</th>
                          <th className="p-2.5">متأخر SLA</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.buildingRows.map((b) => (
                          <tr key={b.buildingId} className="hover:bg-slate-50">
                            <td className="p-2.5 font-bold text-slate-900">
                              {b.nameAr} ({b.buildingId})
                            </td>
                            <td className="p-2.5 font-mono">
                              %{b.scanPct}{' '}
                              <span className="text-[10px] text-slate-500">
                                ({b.scannedFacilities}/{b.requiredFacilities})
                              </span>
                            </td>
                            <td
                              className={`p-2.5 font-mono font-bold ${
                                b.healthScore === null
                                  ? 'text-slate-400'
                                  : b.healthScore >= 80
                                  ? 'text-emerald-700'
                                  : b.healthScore >= 50
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {b.healthScore !== null ? `%${b.healthScore}` : 'غير مفحوص'}
                            </td>
                            <td className="p-2.5 font-mono font-bold text-slate-900">
                              {b.activeIssues}
                            </td>
                            <td className="p-2.5 font-mono font-bold text-rose-600">
                              {b.brokenCount}
                            </td>
                            <td className="p-2.5 font-mono font-bold text-amber-600">
                              {b.needsMaintenanceCount}
                            </td>
                            <td className="p-2.5 font-mono">{b.periodInspections}</td>
                            <td className="p-2.5 font-mono text-emerald-700 font-bold">
                              {b.periodClosed}
                            </td>
                            <td className="p-2.5 font-mono text-purple-700 font-bold">
                              {b.pendingApproval}
                            </td>
                            <td className="p-2.5 font-mono text-rose-700 font-bold">
                              {b.overdueCount}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!isPrintExpanding && totalDetailsPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1 print:hidden">
                      <span>
                        عرض {(safeDetailsPage - 1) * DETAILS_PAGE_SIZE + 1} -{' '}
                        {Math.min(safeDetailsPage * DETAILS_PAGE_SIZE, report.detailItems.length)}{' '}
                        من أصل {report.detailItems.length} (الطباعة والتصدير تشمل الكل 100%)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeDetailsPage <= 1}
                          onClick={() => setDetailsPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="font-mono font-bold px-2">
                          {safeDetailsPage} / {totalDetailsPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeDetailsPage >= totalDetailsPages}
                          onClick={() => setDetailsPage((p) => Math.min(totalDetailsPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 4. Defects & Departments Breakdown */}
              {config.sections.defectsAnalytics && (
                <div className="space-y-4">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <Wrench className="w-4 h-4 text-blue-700" />
                    <span>تحليل الأعطال حسب القسم الفني ونوع المرفق والعيوب الأكثر تكراراً</span>
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="border border-slate-200 rounded-xl overflow-hidden break-inside-avoid">
                      <div className="bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 border-b border-slate-200">
                        توزيع الأعطال حسب الأقسام الفنية
                      </div>
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-bold">
                          <tr>
                            <th className="p-2">القسم</th>
                            <th className="p-2">الإجمالي</th>
                            <th className="p-2">معطل</th>
                            <th className="p-2">مفتوح</th>
                            <th className="p-2">النسبة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {report.departmentBreakdown.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="p-3 text-center text-slate-400">
                                لا توجد أعطال ضمن النطاق المحدد
                              </td>
                            </tr>
                          ) : (
                            report.departmentBreakdown.map((d) => (
                              <tr key={d.department}>
                                <td className="p-2 font-bold text-slate-900">{d.nameAr}</td>
                                <td className="p-2 font-mono">{d.totalCount}</td>
                                <td className="p-2 font-mono text-rose-600">{d.brokenCount}</td>
                                <td className="p-2 font-mono text-amber-700">
                                  {d.openTicketsCount}
                                </td>
                                <td className="p-2 font-mono font-bold">%{d.sharePct}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden break-inside-avoid">
                      <div className="bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 border-b border-slate-200">
                        الأعطال والتكرارات المرصودة ({report.topDefects.length})
                      </div>
                      <div className="max-h-64 overflow-y-auto print:max-h-none print:overflow-visible divide-y divide-slate-100 text-xs">
                        {report.topDefects.length === 0 ? (
                          <div className="p-3 text-center text-slate-400">
                            لا توجد أعطال مسجلة
                          </div>
                        ) : (
                          report.topDefects.map((def) => (
                            <div
                              key={def.defectId}
                              className="p-2.5 flex items-center justify-between gap-2"
                            >
                              <div>
                                <div className="font-bold text-slate-900">{def.labelAr}</div>
                                <div className="text-[10px] text-slate-500">
                                  {def.departmentAr}
                                </div>
                              </div>
                              <div className="font-mono font-bold text-slate-800 shrink-0">
                                {def.count} (%{def.sharePct})
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* 5. Maintenance & Maximo SLA */}
              {config.sections.maintenanceSla && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-indigo-600">
                    <Clock className="w-4 h-4 text-indigo-700" />
                    <span>قياس كفاءة الصيانة وماكسمو واتفاقية مستوى الخدمة (SLA)</span>
                  </h3>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center break-inside-avoid">
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        متوسط التسجيل بماكسمو
                      </span>
                      <span className="text-lg font-black font-mono text-slate-900">
                        {report.slaSummary.avgTimeToMaximoHours !== null
                          ? `${report.slaSummary.avgTimeToMaximoHours} ساعة`
                          : 'غير متوفر'}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        متوسط زمن إغلاق الصيانة
                      </span>
                      <span className="text-lg font-black font-mono text-emerald-700">
                        {report.slaSummary.avgTimeToClosureHours !== null
                          ? `${report.slaSummary.avgTimeToClosureHours} ساعة`
                          : 'غير متوفر'}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
                      <span className="text-[11px] text-slate-500 block font-bold">
                        متوسط تقييم الخدمة
                      </span>
                      <span className="text-lg font-black font-mono text-blue-700">
                        {report.slaSummary.avgServiceRating !== null
                          ? `${report.slaSummary.avgServiceRating} / 5`
                          : 'غير متوفر'}
                      </span>
                    </div>
                    <div className="p-3 rounded-xl border border-rose-200 bg-rose-50">
                      <span className="text-[11px] text-rose-800 block font-bold">
                        المتأخرة (&ge; {report.slaSummary.overdueThresholdDays} أيام)
                      </span>
                      <span className="text-lg font-black font-mono text-rose-700">
                        {report.slaSummary.overdueItems.length}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* 6. Leaders Compliance Performance */}
              {config.sections.leadersPerformance && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    <span>
                      التزام وأداء رواد المباني ({report.leaderRows.length} مبنى)
                    </span>
                  </h3>
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-100 text-slate-800 border-b border-slate-200 font-bold">
                        <tr>
                          <th className="p-2.5">المبنى</th>
                          <th className="p-2.5">رائد المبنى</th>
                          <th className="p-2.5">تغطية المسح</th>
                          <th className="p-2.5">فحوصات الفترة</th>
                          <th className="p-2.5">اعتمادات الإغلاق</th>
                          <th className="p-2.5">بانتظار الاعتماد</th>
                          <th className="p-2.5">جودة التوثيق المصور</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.leaderRows.map((l) => (
                          <tr key={l.buildingId} className="hover:bg-slate-50">
                            <td className="p-2.5 font-bold text-slate-900">
                              {l.buildingNameAr} ({l.buildingId})
                            </td>
                            <td className="p-2.5 text-slate-700">{l.leaderName}</td>
                            <td className="p-2.5 font-mono font-bold">%{l.scanPct}</td>
                            <td className="p-2.5 font-mono">{l.periodInspections}</td>
                            <td className="p-2.5 font-mono text-emerald-700">
                              {l.periodVerifiedClosures}
                            </td>
                            <td className="p-2.5 font-mono text-purple-700">
                              {l.pendingApprovalCount}
                            </td>
                            <td className="p-2.5 font-mono font-bold">
                              %{l.photoDocumentationPct}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!isPrintExpanding && totalDetailsPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1 print:hidden">
                      <span>
                        عرض {(safeDetailsPage - 1) * DETAILS_PAGE_SIZE + 1} -{' '}
                        {Math.min(safeDetailsPage * DETAILS_PAGE_SIZE, report.detailItems.length)}{' '}
                        من أصل {report.detailItems.length} (الطباعة والتصدير تشمل الكل 100%)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeDetailsPage <= 1}
                          onClick={() => setDetailsPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="font-mono font-bold px-2">
                          {safeDetailsPage} / {totalDetailsPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeDetailsPage >= totalDetailsPages}
                          onClick={() => setDetailsPage((p) => Math.min(totalDetailsPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 7. Full Details Table (ALL matching items - ZERO truncation) */}
              {config.sections.fullDetailsTable && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <FileText className="w-4 h-4 text-blue-700" />
                    <span>
                      الجدول التفصيلي الكامل لجميع المرافق والبلاغات ({report.detailItems.length}{' '}
                      سجلاً — بدون اقتطاع)
                    </span>
                  </h3>
                  <div className="border border-slate-200 rounded-xl overflow-x-auto">
                    <table className="w-full text-right text-[11px]">
                      <thead className="bg-slate-100 text-slate-800 border-b border-slate-200 font-bold">
                        <tr>
                          <th className="p-2">المعرف الفريد</th>
                          <th className="p-2">الموقع</th>
                          <th className="p-2">المرفق</th>
                          <th className="p-2">الحالة</th>
                          <th className="p-2">الأعطال</th>
                          <th className="p-2">القسم</th>
                          <th className="p-2">التذكرة وماكسمو</th>
                          <th className="p-2">التاريخ / العمر</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleDetailItems.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="p-4 text-center text-slate-400">
                              لا توجد سجلات مطابقة للفلاتر والفترة المحددة
                            </td>
                          </tr>
                        ) : (
                          visibleDetailItems.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="p-2 font-mono font-bold text-blue-700 break-all">
                                {item.id}
                              </td>
                              <td className="p-2">
                                {item.buildingId} • {item.zoneNameAr} • د{item.floor}
                              </td>
                              <td className="p-2 font-bold text-slate-900">{item.fixtureNameAr}</td>
                              <td className="p-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                    item.status === 'broken'
                                      ? 'bg-rose-100 text-rose-800'
                                      : item.status === 'needs_maintenance'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {item.statusLabelAr}
                                </span>
                              </td>
                              <td className="p-2 text-slate-700">
                                {item.defectLabelsAr.join('، ') || '-'}
                              </td>
                              <td className="p-2">{item.departmentNameAr}</td>
                              <td className="p-2">
                                <div>{item.ticketStatusLabelAr}</div>
                                {item.maximoNumber && (
                                  <div className="font-mono text-[10px] text-indigo-700 font-bold">
                                    #{item.maximoNumber}
                                  </div>
                                )}
                              </td>
                              <td className="p-2 font-mono text-[10px] text-slate-600">
                                <div>{formatEnDate(item.updatedAt)}</div>
                                {item.status !== 'operational' && (
                                  <div>عمر: {item.ageDays} يوم</div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {!isPrintExpanding && totalDetailsPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1 print:hidden">
                      <span>
                        عرض {(safeDetailsPage - 1) * DETAILS_PAGE_SIZE + 1} -{' '}
                        {Math.min(safeDetailsPage * DETAILS_PAGE_SIZE, report.detailItems.length)}{' '}
                        من أصل {report.detailItems.length} (الطباعة والتصدير تشمل الكل 100%)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeDetailsPage <= 1}
                          onClick={() => setDetailsPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="font-mono font-bold px-2">
                          {safeDetailsPage} / {totalDetailsPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeDetailsPage >= totalDetailsPages}
                          onClick={() => setDetailsPage((p) => Math.min(totalDetailsPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 8. Full Photographic Evidence Section (Zero Truncation) */}
              {config.sections.photographicEvidence && config.photoMode !== 'none' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                      <Camera className="w-4 h-4 text-blue-700" />
                      <span>
                        ملحق التوثيق المصور الكامل ({report.photoEvidenceItems.length} مرفقاً —
                        بدون أي اقتطاع أو عينة)
                      </span>
                    </h3>
                    {missingPhotoCount > 0 && !isLoadingMedia && (
                      <button
                        type="button"
                        onClick={() => loadAllMissingPhotos()}
                        className="px-3 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold print:hidden"
                      >
                        تحميل الصور المتبقية ({missingPhotoCount})
                      </button>
                    )}
                  </div>

                  {report.photoEvidenceItems.length === 0 ? (
                    <div className="p-5 rounded-xl border border-slate-200 bg-slate-50 text-center text-xs text-slate-500">
                      لا توجد مرافق مصورة ضمن المعايير والفترة المختارة.
                    </div>
                  ) : (
                    <div
                      className={`grid grid-cols-1 ${
                        config.photoColumns === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'
                      } gap-3`}
                    >
                      {visiblePhotoItems.map((item) => {
                        const photos = extractVaultPhotosForReport(
                          item,
                          mediaMap[item.id],
                          config.photoMode
                        );
                        return (
                          <div
                            key={item.id}
                            className="border border-slate-300 rounded-xl p-3 bg-white flex flex-col gap-2 break-inside-avoid"
                          >
                            {photos.length > 0 ? (
                              <div
                                className={`grid ${
                                  photos.length > 1 ? 'grid-cols-2' : 'grid-cols-1'
                                } gap-2`}
                              >
                                {photos.map((ph, idx) => (
                                  <div
                                    key={`${item.id}-${idx}`}
                                    onClick={() => openPhotoLightbox(item, idx)}
                                    className="group relative rounded-lg overflow-hidden border border-slate-200 bg-slate-50 cursor-pointer"
                                  >
                                    <img
                                      src={ph.url}
                                      alt={`${item.id}-${ph.label}`}
                                      className="w-full h-40 object-cover"
                                    />
                                    <div className="px-2 py-1 bg-slate-100 text-[10px] font-bold text-slate-800 text-center">
                                      {ph.label}
                                    </div>
                                    <span className="absolute top-1.5 right-1.5 bg-black/60 text-white p-1 rounded print:hidden">
                                      <Maximize2 className="w-3 h-3" />
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="h-28 rounded-lg bg-slate-50 border border-dashed border-slate-300 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                                <ImageIcon className="w-4 h-4" />
                                <span>
                                  {isLoadingMedia
                                    ? 'جاري تحميل الصور...'
                                    : 'لا توجد صورة محملة لهذا المرفق'}
                                </span>
                              </div>
                            )}

                            <div className="border-t border-slate-100 pt-2 space-y-0.5 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-bold text-blue-700 break-all">
                                  {item.id}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                                    item.status === 'broken'
                                      ? 'bg-rose-100 text-rose-800'
                                      : item.status === 'needs_maintenance'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {item.statusLabelAr}
                                </span>
                              </div>
                              <div className="font-bold text-slate-900">
                                {item.buildingId} • {item.zoneNameAr} • دور {item.floor} —{' '}
                                {item.fixtureNameAr}
                              </div>
                              <div className="text-slate-600">
                                {item.defectLabelsAr.join('، ') || 'بدون عطل'}
                                {item.maximoNumber ? ` • ماكسمو #${item.maximoNumber}` : ''}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {!isPrintExpanding && totalPhotosPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1 print:hidden">
                      <span>
                        معاينة صور {(safePhotosPage - 1) * PHOTOS_PAGE_SIZE + 1} -{' '}
                        {Math.min(
                          safePhotosPage * PHOTOS_PAGE_SIZE,
                          report.photoEvidenceItems.length
                        )}{' '}
                        من أصل {report.photoEvidenceItems.length} (الطباعة وملف HTML تشمل جميع الصور)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safePhotosPage <= 1}
                          onClick={() => setPhotosPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="font-mono font-bold px-2">
                          {safePhotosPage} / {totalPhotosPages}
                        </span>
                        <button
                          type="button"
                          disabled={safePhotosPage >= totalPhotosPages}
                          onClick={() => setPhotosPage((p) => Math.min(totalPhotosPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 9. Field Notes Log */}
              {config.sections.fieldNotesLog && report.fieldNotes.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 bg-slate-100 px-3 py-2 rounded-xl border-r-4 border-r-blue-600">
                    <FileText className="w-4 h-4 text-slate-700" />
                    <span>سجل الملاحظات الميدانية وأسباب الرفض ({report.fieldNotes.length})</span>
                  </h3>
                  <div className="space-y-2">
                    {visibleFieldNotes.map((n, idx) => (
                      <div
                        key={`${n.fixtureId}-${idx}`}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs break-inside-avoid"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <span className="font-bold text-slate-900">
                            {n.kindAr} —{' '}
                            <span className="font-mono text-blue-700">{n.fixtureId}</span> (
                            {n.locationAr})
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {formatEnDateTime(n.timestamp)}
                          </span>
                        </div>
                        <p className="text-slate-700 whitespace-pre-wrap">{n.text}</p>
                      </div>
                    ))}
                  </div>
                  {!isPrintExpanding && totalNotesPages > 1 && (
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-600 pt-1 print:hidden">
                      <span>
                        عرض {(safeNotesPage - 1) * NOTES_PAGE_SIZE + 1} -{' '}
                        {Math.min(safeNotesPage * NOTES_PAGE_SIZE, report.fieldNotes.length)} من أصل{' '}
                        {report.fieldNotes.length}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeNotesPage <= 1}
                          onClick={() => setNotesPage((p) => Math.max(1, p - 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="font-mono font-bold px-2">
                          {safeNotesPage} / {totalNotesPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeNotesPage >= totalNotesPages}
                          onClick={() => setNotesPage((p) => Math.min(totalNotesPages, p + 1))}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 10. Recommendations & Signoff */}
              {config.sections.recommendationsAndSignoff && (
                <div className="border-t-2 border-slate-300 pt-5 space-y-4 break-inside-avoid">
                  <h4 className="text-sm font-bold text-slate-900">
                    التوصيات المعتمدة المبنية على بيانات الفترة:
                  </h4>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700 leading-relaxed">
                    {report.recommendations.map((rec, i) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ol>

                  {config.customAdminNotes.trim() && (
                    <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50 text-xs text-slate-800">
                      <span className="font-bold text-blue-900 block mb-1">
                        ملاحظات وتوجيهات المشرف العام:
                      </span>
                      <p className="whitespace-pre-wrap">{config.customAdminNotes.trim()}</p>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-8 pt-6 border-t border-slate-200 text-center text-xs text-slate-600">
                    <div>
                      <span className="block font-bold text-slate-900">
                        ممثلو رواد المباني السكنية والجودة
                      </span>
                      <span className="block text-[11px] mt-1 text-slate-400">
                        التوثيق الميداني المعتمد
                      </span>
                    </div>
                    <div>
                      <span className="block font-bold text-slate-900">
                        إدارة الإسكان الطلابي والصيانة والتشغيل
                      </span>
                      <span className="block text-[11px] mt-1 text-slate-400">
                        للاطلاع والمعالجة والمتابعة
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {previewGallery && (
        <ImageViewerModal
          src={previewGallery.items[previewGallery.initialIndex]?.url || null}
          items={previewGallery.items}
          initialIndex={previewGallery.initialIndex}
          title={previewGallery.title}
          onClose={() => setPreviewGallery(null)}
        />
      )}
    </div>
  );
};
