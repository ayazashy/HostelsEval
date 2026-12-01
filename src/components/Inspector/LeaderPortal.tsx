// ============================================================================
// بوابة رائد المبنى والفحص الميداني السريع (Mobile-First Leader Portal)
// تدعم: بوابة التقييم الإلزامي بعد إغلاق الصيانة، الإضافة السريعة للمرافق، والسجل الزمني
// ============================================================================

import React, { useState } from 'react';
import {
  FixtureEvaluation,
  BuildingInfo,
} from '../../types/hostel';
import {
  BATHROOM_CATEGORY_CONFIG,
  loadActiveFacilityCategories,
  addNewFacilityCategory,
  getZoneNameAr,
  inferStandardFixtureCodeFromArabicName,
} from '../../config/facilityTemplates';
import { FixtureCard } from './FixtureCard';
import { EvaluationGateModal } from './EvaluationGateModal';
import { calculateWingHealth, getScoreColor } from '../../utils/healthScore';
import { saveEvaluation } from '../../services/firestoreService';
import {
  getBuildingStructure,
  saveBuildingStructure,
} from '../../utils/buildingStructureStore';
import {
  countBuildingOverrides,
  getActiveZonesForFloor,
  resolveFacilityTemplatesForLocation,
  setBuildingFixtureOverride,
} from '../../utils/facilityResolver';
import { TimelineViewer } from '../Timeline/TimelineViewer';
import {
  ShieldCheck,
  CheckCheck,
  Filter,
  Layers,
  Lock,
  Clock,
  ClipboardList,
  Plus,
  ShieldAlert,
  Star,
  X,
  Check,
} from 'lucide-react';

interface LeaderPortalProps {
  buildings: BuildingInfo[];
  activeBuildingId: string;
  evaluations: FixtureEvaluation[];
  inspectorName: string;
  isAdmin?: boolean;
  initialWingId?: number | null;
  initialFloor?: number | null;
  onChangeBuilding: (buildingId: string) => void;
  onRefreshEvaluations: () => void;
  isReadOnly?: boolean;
  onOpenLogin?: () => void;
}

export const LeaderPortal: React.FC<LeaderPortalProps> = ({
  buildings,
  activeBuildingId,
  evaluations,
  inspectorName,
  isAdmin = false,
  initialWingId = null,
  initialFloor = null,
  onChangeBuilding,
  onRefreshEvaluations,
  isReadOnly = false,
  onOpenLogin,
}) => {
  const currentBuilding = buildings.find((b) => b.id === activeBuildingId) || buildings[0];

  const [portalTab, setPortalTab] = useState<'form' | 'timeline'>('form');
  const [showPendingConfirmTab, setShowPendingConfirmTab] = useState<boolean>(false);
  const [selectedFloor, setSelectedFloor] = useState<number>(() => initialFloor || 1);
  const [selectedWing, setSelectedWing] = useState<number>(() => initialWingId || 1);
  const [selectedCategoryCode, setSelectedCategoryCode] = useState<string>('BTH');
  const [filterStatus, setFilterStatus] = useState<'all' | 'issues'>('all');
  const [categories, setCategories] = useState(() => loadActiveFacilityCategories());
  const [cloudStatus, setCloudStatus] = useState<{ synced: boolean; warning?: string } | null>(null);

  // Quick Add Facility Modal State
  const [showQuickAddModal, setShowQuickAddModal] = useState<boolean>(false);
  const [quickAddMode, setQuickAddMode] = useState<'item' | 'category'>('item');
  const [newItemNameAr, setNewItemNameAr] = useState<string>('');
  const [newItemCount, setNewItemCount] = useState<number>(1);
  const [applyToAllWings, setApplyToAllWings] = useState<boolean>(true);
  const [newCatNameAr, setNewCatNameAr] = useState<string>('');

  // Mandatory Evaluation Gate Modal State (Do not pop up randomly; let leader choose!)
  const [showGateModal, setShowGateModal] = useState<boolean>(false);
  const [selectedGateTicketId, setSelectedGateTicketId] = useState<string | undefined>(undefined);
  const [expandedHistoryTicketIds, setExpandedHistoryTicketIds] = useState<Record<string, boolean>>({});
  const [autoDownloadImages, setAutoDownloadImages] = useState<boolean>(() => {
    try {
      return localStorage.getItem('hostels_leader_auto_download_images') === 'true';
    } catch {
      return false;
    }
  });

  React.useEffect(() => {
    const syncAutoDownload = (e: Event) => {
      const customEv = e as CustomEvent<boolean>;
      if (typeof customEv.detail === 'boolean') {
        setAutoDownloadImages(customEv.detail);
      } else {
        try {
          setAutoDownloadImages(
            localStorage.getItem('hostels_leader_auto_download_images') === 'true'
          );
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('hostels_auto_download_images_changed', syncAutoDownload);
    return () => window.removeEventListener('hostels_auto_download_images_changed', syncAutoDownload);
  }, []);

  const handleToggleLeaderAutoDownload = (checked: boolean) => {
    setAutoDownloadImages(checked);
    try {
      localStorage.setItem('hostels_leader_auto_download_images', checked ? 'true' : 'false');
      window.dispatchEvent(
        new CustomEvent('hostels_auto_download_images_changed', { detail: checked })
      );
    } catch {
      // ignore
    }
  };

  const [structureVersion, setStructureVersion] = useState<number>(0);

  React.useEffect(() => {
    const handleStructUpdate = () => {
      setStructureVersion((v) => v + 1);
    };
    window.addEventListener('hostels_structure_updated', handleStructUpdate);
    window.addEventListener('storage', (e) => {
      if (e.key === 'hostels_structure_version' || e.key === 'hostels_building_structures') {
        handleStructUpdate();
      }
    });

    return () => {
      window.removeEventListener('hostels_structure_updated', handleStructUpdate);
      window.removeEventListener('storage', handleStructUpdate);
    };
  }, []);

  const structure = React.useMemo(() => {
    return getBuildingStructure(currentBuilding.id);
  }, [currentBuilding.id, structureVersion]);

  const floorsCount = structure.floorsCount || currentBuilding.floorsCount || 5;
  const availableZones = React.useMemo(
    () => getActiveZonesForFloor(structure, selectedFloor),
    [structure, selectedFloor]
  );

  React.useEffect(() => {
    if (selectedFloor > floorsCount) {
      setSelectedFloor(1);
    }
  }, [floorsCount, selectedFloor]);

  React.useEffect(() => {
    if (availableZones.length > 0 && !availableZones.includes(selectedWing)) {
      // If switching from floor 2..4 Wing 4 to floor 1, jump directly to Apt 1 (41)
      if (selectedFloor === 1 && selectedWing === 4 && availableZones.includes(41)) {
        setSelectedWing(41);
      } else if (selectedFloor !== 1 && (selectedWing === 41 || selectedWing === 42) && availableZones.includes(4)) {
        setSelectedWing(4);
      } else {
        setSelectedWing(availableZones[0]);
      }
    }
  }, [availableZones, selectedWing, selectedFloor]);

  React.useEffect(() => {
    const handleUpdate = () => {
      setCategories(loadActiveFacilityCategories());
    };
    const handleCloudEvent = (e: any) => {
      if (e.detail?.type === 'save_success') {
        setCloudStatus({ synced: true });
      } else if (e.detail?.type === 'save_warning') {
        setCloudStatus({
          synced: false,
          warning: 'حفظ محلي',
        });
      }
    };

    window.addEventListener('hostels-facilities-updated', handleUpdate);
    window.addEventListener('storage', handleUpdate);
    window.addEventListener('hostels_cloud_sync_event', handleCloudEvent);

    return () => {
      window.removeEventListener('hostels-facilities-updated', handleUpdate);
      window.removeEventListener('storage', handleUpdate);
      window.removeEventListener('hostels_cloud_sync_event', handleCloudEvent);
    };
  }, []);

  // Pending Evaluation Tickets for this Building (Mandatory Gate - Sorted Deterministically by Floor, Wing, Fixture)
  const pendingEvaluationTickets = React.useMemo(() => {
    return evaluations
      .filter(
        (e) =>
          e.buildingId === currentBuilding.id &&
          !e.isDeleted &&
          e.maintenanceTicket?.status === 'pending_evaluation'
      )
      .sort(
        (a, b) =>
          a.floor - b.floor ||
          a.wingId - b.wingId ||
          (a.fixtureIndex || 0) - (b.fixtureIndex || 0)
      );
  }, [evaluations, currentBuilding.id]);

  const isLockedByGate = !isReadOnly && pendingEvaluationTickets.length > 0;

  const resolvePortalFixtureNameAr = (item: (typeof evaluations)[number]): string => {
    if (item.fixtureNameAr && item.fixtureNameAr.trim()) return item.fixtureNameAr.trim();
    for (const cat of categories) {
      const templates = Object.values(cat.wingTemplates || {}).flat();
      const found = templates.find((i) => i.typeCode === item.fixtureTypeCode);
      if (found) return found.nameAr;
    }
    return item.fixtureTypeCode || 'مرفق';
  };

  const formatPortalTimestamp = (ts?: string | number): string => {
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}/${mm}/${dd} - ${hh}:${min}`;
  };

  // Categories available in the selected zone (resolved per building, floor & zone)
  const availableCategoriesForZone = React.useMemo(() => {
    const filtered = categories.filter(
      (cat) =>
        resolveFacilityTemplatesForLocation({
          category: cat,
          floor: selectedFloor,
          wingId: selectedWing,
          structure,
        }).length > 0
    );
    return filtered.length > 0 ? filtered : categories;
  }, [categories, selectedFloor, selectedWing, structure]);

  const activeCategory =
    availableCategoriesForZone.find((cat) => cat.code === selectedCategoryCode) ||
    availableCategoriesForZone[0] ||
    BATHROOM_CATEGORY_CONFIG;

  const wingTemplates = React.useMemo(
    () =>
      resolveFacilityTemplatesForLocation({
        category: activeCategory,
        floor: selectedFloor,
        wingId: selectedWing,
        structure,
      }),
    [activeCategory, selectedFloor, selectedWing, structure]
  );

  const buildingOverridesCount = countBuildingOverrides(structure);

  const currentSectorEvals = evaluations.filter(
    (e) =>
      e.buildingId === currentBuilding.id &&
      Number(e.wingId) === selectedWing &&
      Number(e.floor) === selectedFloor &&
      e.categoryCode === activeCategory.code
  );

  const totalSlotsCount = wingTemplates.reduce((acc, curr) => acc + curr.count, 0);
  const evaluatedCount = currentSectorEvals.length;
  const sectorHealth = calculateWingHealth(currentSectorEvals);
  const sectorColor = getScoreColor(sectorHealth);

  const handleSaveEvaluation = async (evaluation: FixtureEvaluation) => {
    const res = await saveEvaluation(evaluation);
    onRefreshEvaluations();
    return res;
  };

  const handleMarkRemainingAsGood = async () => {
    if (isLockedByGate) {
      setShowGateModal(true);
      return;
    }

    const promises: Promise<any>[] = [];

    wingTemplates.forEach((tmpl) => {
      for (let idx = 1; idx <= tmpl.count; idx++) {
        const exists = currentSectorEvals.some(
          (e) => e.fixtureTypeCode === tmpl.typeCode && Number(e.fixtureIndex) === idx
        );
        if (!exists) {
          const newEval: FixtureEvaluation = {
            id: `${currentBuilding.id}-W${selectedWing}-F${selectedFloor}-${activeCategory.code}-${tmpl.typeCode}-${idx.toString().padStart(2, '0')}`,
            buildingId: currentBuilding.id,
            wingId: selectedWing,
            floor: selectedFloor,
            categoryCode: activeCategory.code,
            fixtureTypeCode: tmpl.typeCode,
            fixtureNameAr: tmpl.nameAr,
            fixtureNameEn: tmpl.nameEn,
            fixtureIndex: idx,
            status: 'operational',
            defects: [],
            rating: 5,
            hasPhoto: false,
            inspectorName,
            updatedAt: new Date().toISOString(),
          };
          promises.push(saveEvaluation(newEval));
        }
      }
    });

    await Promise.all(promises);
    onRefreshEvaluations();
  };

  // Scoped Quick Add Handler (Scopes custom items to current building so other 33 buildings are untouched)
  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickAddMode === 'item') {
      if (!newItemNameAr.trim()) return;
      const inferred = inferStandardFixtureCodeFromArabicName(
        newItemNameAr.trim(),
        activeCategory.code
      );
      const countVal = Math.max(1, Math.min(20, Number(newItemCount) || 1));
      const updatedStruct = setBuildingFixtureOverride(structure, {
        scope: applyToAllWings ? 'building' : 'zone',
        floor: selectedFloor,
        wingId: selectedWing,
        categoryCode: activeCategory.code,
        override: {
          typeCode: inferred.code,
          count: countVal,
          nameAr: newItemNameAr.trim(),
          nameEn: inferred.nameEn,
          isCustomAdded: true,
        },
      });
      await saveBuildingStructure(currentBuilding.id, updatedStruct, true);
      setStructureVersion((v) => v + 1);
      setNewItemNameAr('');
      setNewItemCount(1);
      setShowQuickAddModal(false);
    } else {
      if (!newCatNameAr.trim()) return;
      const existingCodes = new Set(categories.map((c) => c.code.toUpperCase()));
      let idx = 1;
      let autoCatCode = 'CT1';
      while (existingCodes.has(autoCatCode)) {
        idx++;
        autoCatCode = `CT${idx}`;
      }
      const updated = addNewFacilityCategory({
        code: autoCatCode,
        nameAr: newCatNameAr.trim(),
        descriptionAr: newCatNameAr.trim(),
      });
      setCategories([...updated]);
      setSelectedCategoryCode(autoCatCode);
      setNewCatNameAr('');
      setShowQuickAddModal(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 max-w-4xl mx-auto pb-20 sm:pb-8">
      {/* 1. Mandatory Evaluation Gate Alert Banner (منع الإغلاق الصوري) */}
      {pendingEvaluationTickets.length > 0 && (
        <div className="bg-purple-700 text-white rounded-2xl p-4 shadow-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-sm font-bold flex items-center gap-1.5">
                <span>بلاغات مغلقة بانتظار التقييم ({pendingEvaluationTickets.length})</span>
              </h3>
              <p className="text-xs text-purple-100 mt-0.5 leading-relaxed">
                اختر البلاغ المراد معاينته واعتماده من قائمة البلاغات أدناه أو افتح نافذة التقييم.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setShowPendingConfirmTab((prev) => !prev)}
              className="flex-1 sm:flex-initial px-3.5 py-2.5 bg-white/15 hover:bg-white/25 text-white border border-white/30 rounded-xl text-xs font-bold transition shrink-0 flex items-center justify-center gap-1.5"
            >
              <ClipboardList className="w-4 h-4" />
              <span>
                {showPendingConfirmTab
                  ? 'إخفاء قائمة الاعتماد'
                  : `اختيار البلاغ للاعتماد (${pendingEvaluationTickets.length})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedGateTicketId(
                  selectedGateTicketId || pendingEvaluationTickets[0]?.id
                );
                setShowGateModal(true);
              }}
              className="flex-1 sm:flex-initial px-4 py-2.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-xs font-black transition shrink-0 flex items-center justify-center gap-1.5 shadow-sm"
            >
              <Star className="w-4 h-4 fill-slate-950" />
              <span>تقييم البلاغات</span>
            </button>
          </div>
        </div>
      )}

      {/* Pending Confirmation Tab View ("بانتظار الاعتماد") */}
      {showPendingConfirmTab && (
        <div className="bg-white border-2 border-purple-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center font-black text-xs">
                {pendingEvaluationTickets.length}
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  بلاغات بانتظار الاعتماد والتقييم ({pendingEvaluationTickets.length})
                </h3>
                <p className="text-[11px] text-slate-500 font-bold">
                  مرتبة حسب الدور والجناح ورقم المرفق — يمكنك استعراض سجل المحادثة واختيار البلاغ لاعتماده
                </p>
              </div>
            </div>

            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-xs font-bold text-slate-800 cursor-pointer select-none hover:border-blue-400 transition">
              <input
                type="checkbox"
                checked={autoDownloadImages}
                onChange={(e) => handleToggleLeaderAutoDownload(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
              />
              <span>تحميل الصور تلقائياً</span>
            </label>
          </div>

          {pendingEvaluationTickets.length === 0 ? (
            <div className="py-6 text-center text-xs font-bold text-slate-500">
              لا توجد بلاغات بانتظار الاعتماد حالياً في هذا المبنى.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingEvaluationTickets.map((item, idx) => {
                const facName = resolvePortalFixtureNameAr(item);
                const zoneLabel = item.wingId >= 100 ? `غرفة ${item.wingId}` : `جناح ${item.wingId}`;
                const isHistoryOpen = !!expandedHistoryTicketIds[item.id];
                const rawHistory = Array.isArray(item.history) ? [...item.history] : [];
                if (
                  !rawHistory.some((h) => h.action === 'inspection') &&
                  (item.notes || (item.defects && item.defects.length > 0))
                ) {
                  rawHistory.unshift({
                    id: `init_${item.id}`,
                    timestamp: item.updatedAt || new Date().toISOString(),
                    actorName: item.inspectorName || 'قائد المبنى',
                    actorRole: 'leader',
                    action: 'inspection',
                    status: item.status,
                    notes: item.notes || 'بلاغ فحص مرفق',
                    defects: item.defects,
                  });
                }
                if (item.maintenanceTicket?.closedAt) {
                  const closureNote = item.maintenanceTicket.closureNotes;
                  if (
                    !rawHistory.some(
                      (h) =>
                        h.action === 'maintenance_closed' ||
                        (closureNote && h.notes?.includes(closureNote))
                    )
                  ) {
                    rawHistory.push({
                      id: `closed_${item.id}`,
                      timestamp: item.maintenanceTicket.closedAt,
                      actorName: item.maintenanceTicket.closedBy || 'فريق الصيانة / النظافة',
                      actorRole:
                        item.maintenanceTicket.department === 'cleaning'
                          ? 'cleaning'
                          : 'maintenance',
                      action: 'maintenance_closed',
                      status: item.status,
                      notes: closureNote
                        ? `إفادة الإنجاز: ${closureNote}`
                        : 'تم إغلاق البلاغ وإرساله لاعتماد القائد',
                    });
                  }
                }
                const sortedHistory = rawHistory.sort(
                  (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
                );

                return (
                  <div
                    key={item.id}
                    className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 pb-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                            الدور {item.floor} • {zoneLabel}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-purple-700 text-white text-xs font-bold">
                            {facName} (#{item.fixtureIndex})
                          </span>
                        </div>
                        <span className="text-[11px] font-mono font-bold text-slate-500">
                          #{idx + 1} • {item.id}
                        </span>
                      </div>

                      {item.maintenanceTicket?.maximoNumber && (
                        <div className="text-[11px] font-bold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1 inline-flex items-center justify-between">
                          <span>رقم تذكرة ماكسيمو:</span>
                          <span className="font-mono font-black">
                            {item.maintenanceTicket.maximoNumber}
                          </span>
                        </div>
                      )}

                      {item.notes && (
                        <div className="bg-white border border-blue-200 rounded-xl p-2.5 text-xs">
                          <div className="flex items-center justify-between text-[11px] font-bold text-blue-900 mb-0.5">
                            <span>ملاحظة قائد المبنى السابقة:</span>
                            <span className="font-mono text-slate-500">
                              {formatPortalTimestamp(item.updatedAt)}
                            </span>
                          </div>
                          <p className="font-bold text-slate-800 whitespace-pre-wrap">
                            {item.notes}
                          </p>
                        </div>
                      )}

                      {item.maintenanceTicket?.closureNotes && (
                        <div className="bg-white border border-purple-200 rounded-xl p-2.5 text-xs">
                          <div className="flex items-center justify-between text-[11px] font-bold text-purple-900 mb-0.5">
                            <span>إفادة فريق الصيانة / النظافة:</span>
                            <span className="font-mono text-slate-500">
                              {formatPortalTimestamp(item.maintenanceTicket.closedAt)}
                            </span>
                          </div>
                          <p className="font-bold text-slate-800 whitespace-pre-wrap">
                            {item.maintenanceTicket.closureNotes}
                          </p>
                        </div>
                      )}

                      {/* Expandable Conversation History ("سجل المحادثة") */}
                      {isHistoryOpen && (
                        <div className="bg-white border-2 border-blue-200 rounded-xl p-2.5 flex flex-col gap-1.5 max-h-52 overflow-y-auto">
                          <div className="text-[11px] font-black text-blue-950 border-b border-slate-100 pb-1">
                            سجل المحادثة والملاحظات ({sortedHistory.length})
                          </div>
                          {sortedHistory.length === 0 ? (
                            <p className="text-[11px] text-slate-500 py-2 text-center">
                              لا توجد سجلات محادثة إضافية.
                            </p>
                          ) : (
                            sortedHistory.map((ev, hIdx) => (
                              <div
                                key={`${ev.timestamp}_${hIdx}`}
                                className="p-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] flex flex-col gap-0.5"
                              >
                                <div className="flex items-center justify-between gap-1 font-bold text-slate-900">
                                  <span>{ev.actorName}</span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    {formatPortalTimestamp(ev.timestamp)}
                                  </span>
                                </div>
                                {ev.notes && (
                                  <p className="text-slate-700 font-bold whitespace-pre-wrap">
                                    {ev.notes}
                                  </p>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHistoryTicketIds((prev) => ({
                            ...prev,
                            [item.id]: !prev[item.id],
                          }))
                        }
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition border flex items-center justify-center gap-1 ${
                          isHistoryOpen
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-blue-800 border-blue-300 hover:bg-blue-50'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>سجل المحادثة ({sortedHistory.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelectedGateTicketId(item.id);
                          setShowGateModal(true);
                        }}
                        className="flex-1 px-3 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-black transition flex items-center justify-center gap-1.5 shadow-xs"
                      >
                        <Star className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                        <span>تقييم واعتماد البلاغ</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. Compact Top Building & Inspector Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white font-mono font-black text-sm flex items-center justify-center shrink-0">
            {currentBuilding.id}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm sm:text-base font-bold text-slate-900">
                {currentBuilding.nameAr}
              </span>
              {cloudStatus?.synced && (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span>متصل سحابياً</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>{inspectorName}</span>
            </div>
          </div>
        </div>

        {/* Building Selector (Admin Only) or Locked Building Badge + Mode Switcher */}
        <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
          {isAdmin ? (
            <select
              value={activeBuildingId}
              onChange={(e) => onChangeBuilding(e.target.value)}
              className="bg-slate-100 border border-slate-300 text-slate-900 text-xs rounded-xl px-3 py-2 font-bold cursor-pointer"
            >
              {buildings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr} ({b.id})
                </option>
              ))}
            </select>
          ) : (
            <span className="bg-blue-50 border border-blue-200 text-blue-900 text-xs rounded-xl px-3 py-2 font-bold">
              {currentBuilding.nameAr} ({currentBuilding.id})
            </span>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer select-none hover:border-blue-400 transition">
              <input
                type="checkbox"
                checked={autoDownloadImages}
                onChange={(e) => handleToggleLeaderAutoDownload(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-blue-600 cursor-pointer"
              />
              <span>تحميل الصور تلقائياً</span>
            </label>

            <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setShowPendingConfirmTab(false);
                  setPortalTab('form');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                  !showPendingConfirmTab && portalTab === 'form'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5" />
                <span>المرافق</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPendingConfirmTab((prev) => !prev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                  showPendingConfirmTab
                    ? 'bg-purple-700 text-white shadow-xs'
                    : pendingEvaluationTickets.length > 0
                    ? 'text-purple-800 bg-purple-100/80'
                    : 'text-slate-600'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
                <span>بانتظار الاعتماد ({pendingEvaluationTickets.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPendingConfirmTab(false);
                  setPortalTab('timeline');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 ${
                  !showPendingConfirmTab && portalTab === 'timeline'
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>السجل الزمني</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Read-Only Public Visitor Banner */}
      {isReadOnly && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 flex items-center justify-between gap-3 text-amber-900">
          <div className="flex items-center gap-2.5 text-xs">
            <Lock className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="font-bold">وضع المعاينة فقط — سجل الدخول كرائد مبنى لإضافة البلاغات.</span>
          </div>
          <button
            onClick={onOpenLogin}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shrink-0"
          >
            دخول
          </button>
        </div>
      )}

      {portalTab === 'timeline' ? (
        <TimelineViewer
          buildingId={currentBuilding.id}
          canResolve={!isReadOnly}
          currentUserName={inspectorName}
          onRefresh={onRefreshEvaluations}
        />
      ) : (
        <>
          {/* 3. Mobile-First Navigation: Floor -> Wing -> Category (No sticky collision) */}
          <div className="relative z-20 bg-white border border-slate-200 rounded-2xl p-3 shadow-sm flex flex-col gap-2.5">
            {/* Floor Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 shrink-0 ml-1">الدور:</span>
              {Array.from({ length: floorsCount }, (_, i) => i + 1).map((floorNum) => (
                <button
                  key={floorNum}
                  type="button"
                  onClick={() => setSelectedFloor(floorNum)}
                  className={`py-1.5 px-3 rounded-xl text-xs font-bold transition shrink-0 ${
                    selectedFloor === floorNum
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {floorNum === 1 ? 'الدور 1 (الأرضي)' : `دور ${floorNum}`}
                </button>
              ))}
            </div>

            {/* Wing & Building Zone Pills (Floor 1 shows Apt 1 & Apt 2 instead of Wing 4 + Office/Corridors/Roof) */}
            <div className="flex flex-wrap items-center gap-1.5 py-0.5">
              {availableZones.map((wId) => {
                const isSelected = selectedWing === wId;
                const isSpecialZone = wId >= 5;
                const isApartment = wId === 41 || wId === 42;
                return (
                  <button
                    key={wId}
                    type="button"
                    onClick={() => setSelectedWing(wId)}
                    className={`py-2 px-3 rounded-xl border text-center transition shrink-0 flex items-center justify-center gap-1 ${
                      isSelected
                        ? isSpecialZone
                          ? 'bg-purple-700 border-purple-700 text-white font-bold shadow-xs'
                          : isApartment
                          ? 'bg-emerald-700 border-emerald-700 text-white font-bold shadow-xs'
                          : 'bg-blue-50 border-blue-600 text-blue-900 font-bold shadow-xs'
                        : isSpecialZone
                        ? 'bg-purple-50/60 border-purple-200 text-purple-900 hover:bg-purple-100/70'
                        : isApartment
                        ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900 hover:bg-emerald-100/70'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="text-xs font-bold">{getZoneNameAr(wId, true)}</span>
                  </button>
                );
              })}
            </div>

            {/* Category Tabs + Easy "+ إضافة مرفق" Button */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-1.5">
                {availableCategoriesForZone.map((cat) => (
                  <button
                    key={cat.code}
                    type="button"
                    onClick={() => setSelectedCategoryCode(cat.code)}
                    className={`text-xs px-3 py-1.5 rounded-xl font-bold transition shrink-0 ${
                      activeCategory.code === cat.code
                        ? cat.code === 'CLN'
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat.nameAr}
                  </button>
                ))}
              </div>

              {!isReadOnly && (
                <div className="flex items-center gap-1.5 shrink-0">
                  {isAdmin && buildingOverridesCount > 0 && (
                    <span className="px-2 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-bold">
                      {buildingOverridesCount} تخصيص
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isLockedByGate) {
                        setShowGateModal(true);
                        return;
                      }
                      setQuickAddMode('item');
                      setShowQuickAddModal(true);
                    }}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold flex items-center gap-1 shrink-0 transition"
                  >
                    <Plus className="w-3.5 h-3.5 text-emerald-600" />
                    <span>إضافة مرفق</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 4. Sector Progress & 1-Tap "Mark Remaining Operational" */}
          <div className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm border shrink-0"
                style={{
                  backgroundColor: `${sectorColor.hex}15`,
                  borderColor: `${sectorColor.hex}40`,
                  color: sectorColor.hex,
                }}
              >
                {sectorHealth !== null ? `%${sectorHealth}` : '—'}
              </div>
              <div>
                <span className="text-xs font-bold text-slate-900 block">
                  {activeCategory.nameAr} • الدور {selectedFloor} • {getZoneNameAr(selectedWing, false)}
                </span>
                <span className="text-[11px] text-slate-500">
                  تم فحص <strong>{evaluatedCount}</strong> من <strong>{totalSlotsCount}</strong> مرفق
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {!isReadOnly && evaluatedCount < totalSlotsCount && (
                <button
                  type="button"
                  onClick={handleMarkRemainingAsGood}
                  className="flex-1 sm:flex-initial px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>تعيين المتبقي ({totalSlotsCount - evaluatedCount}) كسليم</span>
                </button>
              )}

              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                <button
                  type="button"
                  onClick={() => setFilterStatus('all')}
                  className={`px-2.5 py-1 rounded-lg font-bold ${
                    filterStatus === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  الكل
                </button>
                <button
                  type="button"
                  onClick={() => setFilterStatus('issues')}
                  className={`px-2.5 py-1 rounded-lg font-bold ${
                    filterStatus === 'issues' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600'
                  }`}
                >
                  الأعطال
                </button>
              </div>
            </div>
          </div>

          {/* 5. Compact Mobile-Friendly Fixtures List */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {wingTemplates.map((template) => {
              const slots = [];
              for (let idx = 1; idx <= template.count; idx++) {
                const targetFixtureId = `${currentBuilding.id}-W${selectedWing}-F${selectedFloor}-${activeCategory.code}-${template.typeCode}-${idx.toString().padStart(2, '0')}`;

                const existing = evaluations.find(
                  (e) =>
                    e.id === targetFixtureId ||
                    (e.buildingId === currentBuilding.id &&
                      Number(e.wingId) === selectedWing &&
                      Number(e.floor) === selectedFloor &&
                      e.categoryCode === activeCategory.code &&
                      e.fixtureTypeCode === template.typeCode &&
                      Number(e.fixtureIndex) === idx)
                );

                if (
                  filterStatus === 'issues' &&
                  (!existing || existing.status === 'operational')
                ) {
                  continue;
                }

                slots.push(
                  <FixtureCard
                    key={targetFixtureId}
                    buildingId={currentBuilding.id}
                    wingId={selectedWing}
                    floor={selectedFloor}
                    categoryCode={activeCategory.code}
                    template={template}
                    fixtureIndex={idx}
                    existingEvaluation={existing}
                    inspectorName={inspectorName}
                    onSave={handleSaveEvaluation}
                    onRefresh={onRefreshEvaluations}
                    isReadOnly={isReadOnly}
                    isLockedByEvaluationGate={isLockedByGate}
                    onOpenGateModal={() => setShowGateModal(true)}
                    onOpenLogin={onOpenLogin}
                  />
                );
              }
              return slots;
            })}
          </div>

          {/* Bottom Quick-Add Card for easy discovery on phones */}
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                if (isLockedByGate) {
                  setShowGateModal(true);
                  return;
                }
                setQuickAddMode('item');
                setShowQuickAddModal(true);
              }}
              className="w-full py-3.5 border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl bg-white hover:bg-blue-50/40 text-slate-700 hover:text-blue-700 text-xs font-bold flex items-center justify-center gap-2 transition"
            >
              <Plus className="w-4 h-4 text-blue-600" />
              <span>إضافة مرفق في ({activeCategory.nameAr})</span>
            </button>
          )}
        </>
      )}

      {/* Quick Add Facility / Category Modal */}
      {showQuickAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl p-5 flex flex-col gap-4 animate-in slide-in-from-bottom-4 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-600" />
                <span>إضافة سريعة للمرافق</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickAddModal(false)}
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setQuickAddMode('item')}
                className={`py-2 rounded-lg transition ${
                  quickAddMode === 'item' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                }`}
              >
                مرفق داخل "{activeCategory.nameAr}"
              </button>
              <button
                type="button"
                onClick={() => setQuickAddMode('category')}
                className={`py-2 rounded-lg transition ${
                  quickAddMode === 'category' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                }`}
              >
                قسم مرافق جديد
              </button>
            </div>

            <form onSubmit={handleQuickAddSubmit} className="flex flex-col gap-3.5 text-xs">
              {quickAddMode === 'item' ? (
                <>
                  <div className="flex flex-col gap-1">
                    <label className="font-bold text-slate-700">اسم المرفق الجديد:</label>
                    <input
                      type="text"
                      value={newItemNameAr}
                      onChange={(e) => setNewItemNameAr(e.target.value)}
                      placeholder="مثال: براد مياه، مرآة، باب، إنارة سقف..."
                      required
                      autoFocus
                      className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900 focus:bg-white"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="font-bold text-slate-700">العدد في كل جناح:</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={newItemCount}
                      onChange={(e) => setNewItemCount(Number(e.target.value) || 1)}
                      className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900 font-bold"
                    />
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                    <input
                      type="checkbox"
                      checked={applyToAllWings}
                      onChange={(e) => setApplyToAllWings(e.target.checked)}
                      className="rounded text-blue-600"
                    />
                    <span className="font-bold text-slate-700">
                      إضافة لجميع الأجنحة (1 إلى 4)
                    </span>
                  </label>
                </>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="font-bold text-slate-700">اسم قسم المرافق الجديد:</label>
                  <input
                    type="text"
                    value={newCatNameAr}
                    onChange={(e) => setNewCatNameAr(e.target.value)}
                    placeholder="مثال: الممرات والإنارة، التكييف، المصاعد..."
                    required
                    autoFocus
                    className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900 focus:bg-white"
                  />
                </div>
              )}

              <button
                type="submit"
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl shadow-sm flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>إضافة فوراً للاستمارة</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Evaluation Gate Modal */}
      {showGateModal && isLockedByGate && (
        <EvaluationGateModal
          buildingId={currentBuilding.id}
          pendingTickets={pendingEvaluationTickets}
          leaderName={inspectorName}
          initialTicketId={selectedGateTicketId}
          onEvaluated={() => {
            onRefreshEvaluations();
          }}
          onClose={() => setShowGateModal(false)}
        />
      )}
    </div>
  );
};
