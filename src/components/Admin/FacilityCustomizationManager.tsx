// ============================================================================
// إدارة وتخصيص المرافق السحابية (Per-Building, Per-Zone, Per-Floor & Global)
// تتيح للمشرف العام تخصيص أعداد وأسماء المرافق لكل مبنى أو جناح أو دور على حدة
// ============================================================================

import React, { useState, useEffect, useMemo } from 'react';
import { BUILDINGS_CONFIG } from '../../config/buildings';
import {
  BuildingStructure,
  FacilityCategoryConfig,
  FacilityCategoryCode,
} from '../../types/hostel';
import {
  DEFECT_TAGS,
  getZoneNameAr,
  loadActiveFacilityCategories,
  addNewFacilityCategory,
  removeFacilityCategory,
  addNewFacilityItem,
  updateGlobalFacilityItem,
  removeFacilityItem,
  resetGlobalFacilitiesToDefault,
  inferStandardFixtureCodeFromArabicName,
} from '../../config/facilityTemplates';
import {
  getBuildingStructure,
  loadAllBuildingStructures,
  saveBuildingStructure,
  saveMultipleBuildingStructures,
} from '../../utils/buildingStructureStore';
import {
  ALL_STANDARD_ZONE_IDS,
  clearBuildingFixtureOverride,
  copyBuildingFacilityOverrides,
  countBuildingOverrides,
  getActiveZonesForFloor,
  resolveFacilityTemplatesForLocation,
  setBuildingFixtureOverride,
} from '../../utils/facilityResolver';
import { logAuditEvent } from '../../services/authService';
import {
  Building2,
  Check,
  Cloud,
  Copy,
  Edit3,
  FolderPlus,
  Layers,
  Minus,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
  X,
} from 'lucide-react';

interface FacilityCustomizationManagerProps {
  initialBuildingId?: string;
}

export const FacilityCustomizationManager: React.FC<FacilityCustomizationManagerProps> = ({
  initialBuildingId,
}) => {
  const [editorMode, setEditorMode] = useState<'building' | 'global'>('building');
  const [categories, setCategories] = useState<FacilityCategoryConfig[]>(() =>
    loadActiveFacilityCategories()
  );
  const [selectedCategoryCode, setSelectedCategoryCode] = useState<FacilityCategoryCode>('BTH');

  // Building-Scoped Override Editor State
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>(
    () => initialBuildingId || 'B05'
  );
  const [allStructures, setAllStructures] = useState<Record<string, BuildingStructure>>(() =>
    loadAllBuildingStructures()
  );
  const [structure, setStructure] = useState<BuildingStructure>(() =>
    getBuildingStructure(initialBuildingId || 'B05')
  );
  const [scope, setScope] = useState<'building' | 'zone' | 'floor_zone'>('building');
  const [selectedFloor, setSelectedFloor] = useState<number>(1);
  const [selectedWing, setSelectedWing] = useState<number>(1);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'cloud_synced' | 'local_only'>(
    'idle'
  );

  // Building Custom Fixture Add Form
  const [showBuildingAddForm, setShowBuildingAddForm] = useState<boolean>(false);
  const [bAddNameAr, setBAddNameAr] = useState<string>('');
  const [bAddCount, setBAddCount] = useState<number>(1);
  const [bAddDefects, setBAddDefects] = useState<string[]>(['broken', 'leak', 'rust']);

  // Copy to Other Buildings Panel
  const [showCopyPanel, setShowCopyPanel] = useState<boolean>(false);
  const [copyTargets, setCopyTargets] = useState<string[]>([]);
  const [copyIncludeLayout, setCopyIncludeLayout] = useState<boolean>(false);
  const [isCopying, setIsCopying] = useState<boolean>(false);

  // Global Defaults Editor States
  const [isAddingCategory, setIsAddingCategory] = useState<boolean>(false);
  const [isAddingGlobalFixture, setIsAddingGlobalFixture] = useState<boolean>(false);
  const [newCategoryName, setNewCategoryName] = useState<string>('');
  const [newCategoryCode, setNewCategoryCode] = useState<string>('');
  const [newCategoryDesc, setNewCategoryDesc] = useState<string>('');
  const [newFixtureName, setNewFixtureName] = useState<string>('');
  const [newFixtureCode, setNewFixtureCode] = useState<string>('');
  const [newFixtureCount, setNewFixtureCount] = useState<number>(1);
  const [selectedGlobalWings, setSelectedGlobalWings] = useState<number[]>([1, 2, 3, 4, 41, 42]);
  const [selectedGlobalDefects, setSelectedGlobalDefects] = useState<string[]>([
    'broken',
    'leak',
    'rust',
  ]);
  const [editingGlobalTypeCode, setEditingGlobalTypeCode] = useState<string | null>(null);
  const [editGlobalNameAr, setEditGlobalNameAr] = useState<string>('');
  const [editGlobalCountsByZone, setEditGlobalCountsByZone] = useState<Record<number, number>>({});
  const [editGlobalDefects, setEditGlobalDefects] = useState<string[]>([]);

  useEffect(() => {
    if (initialBuildingId) {
      setSelectedBuildingId(initialBuildingId);
      setStructure(getBuildingStructure(initialBuildingId));
      setEditorMode('building');
    }
  }, [initialBuildingId]);

  useEffect(() => {
    const handleFacilitiesUpdate = () => setCategories(loadActiveFacilityCategories());
    const handleStructureUpdate = (e: any) => {
      setAllStructures(loadAllBuildingStructures());
      if (e?.detail?.fromCloud) {
        setStructure(getBuildingStructure(selectedBuildingId));
      }
    };
    window.addEventListener('hostels-facilities-updated', handleFacilitiesUpdate);
    window.addEventListener('hostels_structure_updated', handleStructureUpdate);
    return () => {
      window.removeEventListener('hostels-facilities-updated', handleFacilitiesUpdate);
      window.removeEventListener('hostels_structure_updated', handleStructureUpdate);
    };
  }, [selectedBuildingId]);

  const activeCategory =
    categories.find((c) => c.code === selectedCategoryCode) || categories[0];

  const availableFloors = useMemo(() => {
    const count = structure.floorsCount || 5;
    return Array.from({ length: count }, (_, i) => i + 1);
  }, [structure.floorsCount]);

  const activeZonesForSelectedFloor = useMemo(
    () => getActiveZonesForFloor(structure, selectedFloor),
    [structure, selectedFloor]
  );

  const allBuildingZones = useMemo(() => {
    const set = new Set<number>();
    for (const f of availableFloors) {
      for (const z of getActiveZonesForFloor(structure, f)) {
        set.add(z);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [structure, availableFloors]);

  useEffect(() => {
    const validZones =
      scope === 'floor_zone' ? activeZonesForSelectedFloor : allBuildingZones;
    if (validZones.length > 0 && !validZones.includes(selectedWing)) {
      setSelectedWing(validZones[0]);
    }
  }, [scope, activeZonesForSelectedFloor, allBuildingZones, selectedWing]);

  const handleSelectBuilding = (bId: string) => {
    setSelectedBuildingId(bId);
    setStructure(getBuildingStructure(bId));
    setSaveStatus('idle');
    setShowCopyPanel(false);
    setCopyTargets([]);
  };

  // Collect all unique fixtures relevant to the active building/scope/category
  const scopedFixtureRows = useMemo(() => {
    if (!activeCategory) return [];
    const catCode = activeCategory.code.toUpperCase();
    const effectiveWing = scope === 'building' ? 1 : selectedWing;
    const effectiveFloor = scope === 'floor_zone' ? selectedFloor : 1;

    const baseTemplates =
      activeCategory.wingTemplates?.[effectiveWing] !== undefined
        ? activeCategory.wingTemplates[effectiveWing]
        : activeCategory.wingTemplates?.[1] || [];

    const resolvedTemplates = resolveFacilityTemplatesForLocation({
      category: activeCategory,
      floor: effectiveFloor,
      wingId: effectiveWing,
      structure,
    });

    const ov = structure.facilityOverrides;
    const scopeOverrideMap =
      scope === 'building'
        ? ov?.byBuilding?.[catCode]
        : scope === 'zone'
        ? ov?.byZone?.[`W${effectiveWing}`]?.[catCode]
        : ov?.byFloorZone?.[`F${effectiveFloor}-W${effectiveWing}`]?.[catCode];

    const byTypeCode = new Map<
      string,
      {
        typeCode: string;
        nameAr: string;
        globalCount: number;
        globalWingSummary: string;
        effectiveCount: number;
        hasScopeOverride: boolean;
        scopeOverrideCount?: number;
        hasParentOverride: boolean;
      }
    >();

    // Global defaults per zone for informational summary
    const w1Count = activeCategory.wingTemplates?.[1]?.find((t) => t.typeCode)?.count;
    void w1Count;

    for (const bt of baseTemplates) {
      const codeUpper = bt.typeCode.toUpperCase();
      const cW1 =
        activeCategory.wingTemplates?.[1]?.find((t) => t.typeCode.toUpperCase() === codeUpper)
          ?.count ?? 0;
      const cW3 =
        activeCategory.wingTemplates?.[3]?.find((t) => t.typeCode.toUpperCase() === codeUpper)
          ?.count ?? cW1;
      const summary =
        cW1 === cW3 ? `${cW1} (جميع الأجنحة)` : `أجنحة 1-2: ${cW1} • أجنحة 3-4: ${cW3}`;

      const resItem = resolvedTemplates.find((r) => r.typeCode.toUpperCase() === codeUpper);
      const ovItem = scopeOverrideMap?.[codeUpper];
      const bOvItem = ov?.byBuilding?.[catCode]?.[codeUpper];
      const zOvItem = ov?.byZone?.[`W${effectiveWing}`]?.[catCode]?.[codeUpper];

      byTypeCode.set(codeUpper, {
        typeCode: codeUpper,
        nameAr: ovItem?.nameAr || resItem?.nameAr || bt.nameAr,
        globalCount: bt.count,
        globalWingSummary: summary,
        effectiveCount: ovItem ? ovItem.count : resItem ? resItem.count : 0,
        hasScopeOverride: !!ovItem,
        scopeOverrideCount: ovItem?.count,
        hasParentOverride:
          scope === 'floor_zone'
            ? Boolean(bOvItem || zOvItem)
            : scope === 'zone'
            ? Boolean(bOvItem)
            : false,
      });
    }

    // Also include fixtures present in resolved or override maps even if not in baseTemplates (e.g. count=0 or customAdded)
    const extraMaps = [
      ...(scopeOverrideMap ? Object.values(scopeOverrideMap) : []),
      ...(ov?.byBuilding?.[catCode] ? Object.values(ov.byBuilding[catCode]) : []),
      ...(scope !== 'building' && ov?.byZone?.[`W${effectiveWing}`]?.[catCode]
        ? Object.values(ov.byZone[`W${effectiveWing}`][catCode])
        : []),
    ];

    for (const ovItem of extraMaps) {
      if (!ovItem || !ovItem.typeCode) continue;
      const codeUpper = ovItem.typeCode.toUpperCase();
      if (byTypeCode.has(codeUpper)) continue;
      const resItem = resolvedTemplates.find((r) => r.typeCode.toUpperCase() === codeUpper);
      const exactScopeOv = scopeOverrideMap?.[codeUpper];
      byTypeCode.set(codeUpper, {
        typeCode: codeUpper,
        nameAr: exactScopeOv?.nameAr || resItem?.nameAr || ovItem.nameAr || codeUpper,
        globalCount: 0,
        globalWingSummary: 'مرفق مخصّص لهذا المبنى',
        effectiveCount: exactScopeOv ? exactScopeOv.count : resItem ? resItem.count : 0,
        hasScopeOverride: !!exactScopeOv,
        scopeOverrideCount: exactScopeOv?.count,
        hasParentOverride: false,
      });
    }

    return Array.from(byTypeCode.values());
  }, [activeCategory, structure, scope, selectedWing, selectedFloor]);

  const handleSetCountOverride = (typeCode: string, nameAr: string, nextCount: number) => {
    if (!activeCategory) return;
    const clamped = Math.max(0, Math.min(20, Math.round(nextCount)));
    const nextStruct = setBuildingFixtureOverride(structure, {
      scope,
      floor: selectedFloor,
      wingId: selectedWing,
      categoryCode: activeCategory.code,
      override: {
        typeCode,
        count: clamped,
        nameAr,
      },
    });
    setStructure(nextStruct);
    setSaveStatus('idle');
  };

  const handleClearSingleOverride = (typeCode: string) => {
    if (!activeCategory) return;
    const nextStruct = clearBuildingFixtureOverride(structure, {
      scope,
      floor: selectedFloor,
      wingId: selectedWing,
      categoryCode: activeCategory.code,
      typeCode,
    });
    setStructure(nextStruct);
    setSaveStatus('idle');
  };

  const handleSaveBuildingOverrides = async (structToSave: BuildingStructure = structure) => {
    setSaveStatus('saving');
    const res = await saveBuildingStructure(selectedBuildingId, structToSave, true);
    setAllStructures(loadAllBuildingStructures());
    setSaveStatus(res.cloudSynced ? 'cloud_synced' : 'local_only');
    logAuditEvent({
      actorName: 'المشرف العام',
      actorRole: 'admin',
      buildingId: selectedBuildingId,
      action: 'feature_toggled',
      details: `تحديث تخصيص المرافق لمبنى ${selectedBuildingId} (عدد التخصيصات: ${countBuildingOverrides(
        structToSave
      )})`,
    });
    setTimeout(() => setSaveStatus('idle'), 3500);
  };

  const handleAddBuildingCustomFixture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCategory || !bAddNameAr.trim()) return;
    const inferred = inferStandardFixtureCodeFromArabicName(
      bAddNameAr.trim(),
      activeCategory.code
    );
    const nextStruct = setBuildingFixtureOverride(structure, {
      scope,
      floor: selectedFloor,
      wingId: selectedWing,
      categoryCode: activeCategory.code,
      override: {
        typeCode: inferred.code,
        count: Math.max(1, Math.min(20, Number(bAddCount) || 1)),
        nameAr: bAddNameAr.trim(),
        nameEn: inferred.nameEn,
        defaultDefectTags: bAddDefects,
        isCustomAdded: true,
      },
    });
    setStructure(nextStruct);
    setBAddNameAr('');
    setBAddCount(1);
    setShowBuildingAddForm(false);
    await handleSaveBuildingOverrides(nextStruct);
  };

  const handleResetBuildingOverrides = async () => {
    if (
      !confirm(
        `إزالة جميع التخصيصات المخصصة للمبنى ${selectedBuildingId} والعودة للقوالب العامة؟`
      )
    ) {
      return;
    }
    const cleared: BuildingStructure = {
      ...structure,
      facilityOverrides: undefined,
      updatedAt: new Date().toISOString(),
    };
    setStructure(cleared);
    await handleSaveBuildingOverrides(cleared);
  };

  const handleCopyToTargets = async () => {
    if (copyTargets.length === 0) return;
    setIsCopying(true);
    try {
      const batch: Record<string, BuildingStructure> = {};
      for (const targetBId of copyTargets) {
        const targetCurr = getBuildingStructure(targetBId);
        batch[targetBId] = copyBuildingFacilityOverrides(
          structure,
          targetCurr,
          copyIncludeLayout
        );
      }
      const res = await saveMultipleBuildingStructures(batch, true);
      setAllStructures(loadAllBuildingStructures());
      setShowCopyPanel(false);
      setCopyTargets([]);
      setSaveStatus(res.cloudSynced ? 'cloud_synced' : 'local_only');
      logAuditEvent({
        actorName: 'المشرف العام',
        actorRole: 'admin',
        buildingId: selectedBuildingId,
        action: 'cloud_sync',
        details: `نسخ تخصيصات مرافق ${selectedBuildingId} إلى: ${copyTargets.join(', ')}`,
      });
      setTimeout(() => setSaveStatus('idle'), 3500);
    } finally {
      setIsCopying(false);
    }
  };

  // Global Category & Fixture Handlers
  const handleAddCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim() || !newCategoryCode.trim()) return;
    const code = newCategoryCode.trim().toUpperCase();
    const updated = addNewFacilityCategory({
      code,
      nameAr: newCategoryName.trim(),
      descriptionAr: newCategoryDesc.trim() || newCategoryName.trim(),
    });
    setCategories([...updated]);
    setSelectedCategoryCode(code);
    setIsAddingCategory(false);
    setNewCategoryName('');
    setNewCategoryCode('');
    setNewCategoryDesc('');
    logAuditEvent({
      actorName: 'المشرف العام',
      actorRole: 'admin',
      buildingId: 'ALL',
      action: 'feature_toggled',
      details: `إنشاء قسم مرافق عام: ${newCategoryName} (${code})`,
    });
  };

  const handleDeleteCategory = (catCode: string, catName: string) => {
    if (confirm(`حذف تصنيف "${catName}" بالكامل؟`)) {
      const updated = removeFacilityCategory(catCode);
      setCategories([...updated]);
      if (selectedCategoryCode === catCode) {
        setSelectedCategoryCode(updated[0]?.code || 'BTH');
      }
      logAuditEvent({
        actorName: 'المشرف العام',
        actorRole: 'admin',
        buildingId: 'ALL',
        action: 'feature_toggled',
        details: `حذف تصنيف مرافق عام: ${catName} (${catCode})`,
      });
    }
  };

  const handleAddGlobalFixtureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCategory || !newFixtureName.trim() || !newFixtureCode.trim()) return;
    const updated = addNewFacilityItem({
      categoryCode: activeCategory.code,
      nameAr: newFixtureName.trim(),
      typeCode: newFixtureCode.trim().toUpperCase(),
      count: Math.max(1, Math.min(20, Number(newFixtureCount) || 1)),
      wings: selectedGlobalWings,
      defaultDefectTags: selectedGlobalDefects,
    });
    setCategories([...updated]);
    setNewFixtureName('');
    setNewFixtureCode('');
    setNewFixtureCount(1);
    setIsAddingGlobalFixture(false);
    logAuditEvent({
      actorName: 'المشرف العام',
      actorRole: 'admin',
      buildingId: 'ALL',
      action: 'feature_toggled',
      details: `إضافة مرفق عام: ${newFixtureName} (${newFixtureCode.toUpperCase()})`,
    });
  };

  const startEditingGlobalFixture = (typeCode: string) => {
    if (!activeCategory) return;
    const sample = Object.values(activeCategory.wingTemplates)
      .flat()
      .find((t) => t.typeCode === typeCode);
    if (!sample) return;
    const countsByZone: Record<number, number> = {};
    for (const zId of ALL_STANDARD_ZONE_IDS) {
      const tmpl = activeCategory.wingTemplates[zId]?.find((t) => t.typeCode === typeCode);
      countsByZone[zId] = tmpl ? tmpl.count : 0;
    }
    setEditingGlobalTypeCode(typeCode);
    setEditGlobalNameAr(sample.nameAr);
    setEditGlobalCountsByZone(countsByZone);
    setEditGlobalDefects(sample.defaultDefectTags || []);
  };

  const handleSaveGlobalFixtureEdit = () => {
    if (!activeCategory || !editingGlobalTypeCode) return;
    const updated = updateGlobalFacilityItem({
      categoryCode: activeCategory.code,
      typeCode: editingGlobalTypeCode,
      nameAr: editGlobalNameAr,
      defaultDefectTags: editGlobalDefects,
      countsByZone: editGlobalCountsByZone,
    });
    setCategories([...updated]);
    logAuditEvent({
      actorName: 'المشرف العام',
      actorRole: 'admin',
      buildingId: 'ALL',
      action: 'feature_toggled',
      details: `تعديل القالب العام للمرفق: ${editGlobalNameAr} (${editingGlobalTypeCode})`,
    });
    setEditingGlobalTypeCode(null);
  };

  const handleDeleteGlobalFixture = (typeCode: string, nameAr: string) => {
    if (!activeCategory) return;
    if (confirm(`حذف مرفق "${nameAr}" من القوالب العامة؟`)) {
      const updated = removeFacilityItem(activeCategory.code, typeCode);
      setCategories([...updated]);
      if (editingGlobalTypeCode === typeCode) setEditingGlobalTypeCode(null);
      logAuditEvent({
        actorName: 'المشرف العام',
        actorRole: 'admin',
        buildingId: 'ALL',
        action: 'feature_toggled',
        details: `حذف مرفق عام: ${nameAr} (${typeCode})`,
      });
    }
  };

  const activeOverridesCount = countBuildingOverrides(structure);

  return (
    <div className="flex flex-col gap-5">
      {/* Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center shrink-0">
            <Sliders className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              إدارة وتخصيص المرافق لكل مبنى وجناح ودور
            </h3>
            <p className="text-[11px] text-slate-500 font-bold">
              تُحفظ التخصيصات سحابياً وتنعكس فوراً في استمارة قائد المبنى ومؤشرات الإنجاز
            </p>
          </div>
        </div>

        <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setEditorMode('building')}
            className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
              editorMode === 'building'
                ? 'bg-blue-700 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>تخصيص مبنى / جناح / دور</span>
          </button>
          <button
            type="button"
            onClick={() => setEditorMode('global')}
            className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
              editorMode === 'global'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>القوالب العامة (جميع المباني)</span>
          </button>
        </div>
      </div>

      {/* Category Switcher */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700">أقسام المرافق:</span>
            <div className="flex gap-1.5 flex-wrap">
              {categories.map((c) => (
                <div
                  key={c.code}
                  className={`inline-flex items-center rounded-xl text-xs font-bold transition border ${
                    activeCategory?.code === c.code
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategoryCode(c.code);
                      setEditingGlobalTypeCode(null);
                    }}
                    className="px-3 py-1.5"
                  >
                    {c.nameAr} ({c.code})
                  </button>
                  {editorMode === 'global' && c.code !== 'BTH' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCategory(c.code, c.nameAr);
                      }}
                      className={`p-1 pl-2 hover:text-rose-500 transition ${
                        activeCategory?.code === c.code ? 'text-blue-200' : 'text-slate-400'
                      }`}
                      title="حذف القسم"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {editorMode === 'global' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsAddingCategory(!isAddingCategory);
                  setIsAddingGlobalFixture(false);
                }}
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>{isAddingCategory ? 'إغلاق' : 'إضافة قسم جديد'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAddingGlobalFixture(!isAddingGlobalFixture);
                  setIsAddingCategory(false);
                }}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAddingGlobalFixture ? 'إغلاق' : 'إضافة مرفق عام'}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* MODE 1: PER-BUILDING / PER-ZONE / PER-FLOOR CUSTOMIZATION */}
      {editorMode === 'building' && activeCategory && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm flex flex-col gap-4">
          {/* Top Bar: Building Selector + Cloud Save Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-bold text-slate-800">المبنى:</label>
              <select
                value={selectedBuildingId}
                onChange={(e) => handleSelectBuilding(e.target.value)}
                className="bg-slate-50 border border-slate-300 text-slate-900 text-xs rounded-xl px-3 py-2 font-bold focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {BUILDINGS_CONFIG.map((b) => {
                  const ovCount = countBuildingOverrides(allStructures[b.id]);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.nameAr} ({b.id}){ovCount > 0 ? ` — ${ovCount} تخصيص` : ''}
                    </option>
                  );
                })}
              </select>

              {activeOverridesCount > 0 && (
                <span className="px-2.5 py-1 rounded-lg bg-purple-50 text-purple-800 border border-purple-200 text-[11px] font-bold">
                  {activeOverridesCount} تخصيص نشط على {selectedBuildingId}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {saveStatus === 'cloud_synced' && (
                <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 flex items-center gap-1.5">
                  <Cloud className="w-4 h-4 text-emerald-600" />
                  <span>تم الحفظ والمزامنة سحابياً</span>
                </span>
              )}
              {saveStatus === 'local_only' && (
                <span className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-200 flex items-center gap-1.5">
                  <Check className="w-4 h-4" />
                  <span>حُفظ محلياً</span>
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowCopyPanel((prev) => !prev)}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>نسخ لمباني أخرى</span>
              </button>

              {activeOverridesCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetBuildingOverrides}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>استعادة الافتراضي للمبنى</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleSaveBuildingOverrides()}
                disabled={saveStatus === 'saving'}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
              >
                <Save className="w-4 h-4" />
                <span>{saveStatus === 'saving' ? 'جاري الحفظ...' : 'حفظ ومزامنة سحابياً'}</span>
              </button>
            </div>
          </div>

          {/* Copy Building Overrides Panel */}
          {showCopyPanel && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 flex flex-col gap-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-blue-950">
                  نسخ تخصيصات ({selectedBuildingId}) إلى مباني أخرى:
                </span>
                <button
                  type="button"
                  onClick={() => setShowCopyPanel(false)}
                  className="p-1 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <label className="inline-flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={copyIncludeLayout}
                  onChange={(e) => setCopyIncludeLayout(e.target.checked)}
                  className="rounded accent-blue-600"
                />
                <span>تضمين هيكلية الأدوار والأجنحة أيضاً عند النسخ</span>
              </label>
              <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-9 gap-1.5">
                {BUILDINGS_CONFIG.filter((b) => b.id !== selectedBuildingId).map((b) => {
                  const checked = copyTargets.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() =>
                        setCopyTargets((prev) =>
                          checked ? prev.filter((id) => id !== b.id) : [...prev, b.id]
                        )
                      }
                      className={`px-2 py-1.5 rounded-lg border font-bold transition ${
                        checked
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-blue-400'
                      }`}
                    >
                      {b.id}
                    </button>
                  );
                })}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={copyTargets.length === 0 || isCopying}
                  onClick={handleCopyToTargets}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-xl font-bold flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>
                    {isCopying
                      ? 'جاري النسخ...'
                      : `تطبيق وحفظ على (${copyTargets.length}) مبنى`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Scope Selector */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-700">نطاق التخصيص:</span>
              <div className="flex flex-wrap gap-1.5 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setScope('building')}
                  className={`px-3 py-1.5 rounded-xl border transition ${
                    scope === 'building'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  كامل المبنى (جميع الأدوار والأجنحة)
                </button>
                <button
                  type="button"
                  onClick={() => setScope('zone')}
                  className={`px-3 py-1.5 rounded-xl border transition ${
                    scope === 'zone'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  جناح / شقة محددة (كل الأدوار)
                </button>
                <button
                  type="button"
                  onClick={() => setScope('floor_zone')}
                  className={`px-3 py-1.5 rounded-xl border transition ${
                    scope === 'floor_zone'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  دور + جناح / شقة محددة
                </button>
              </div>
            </div>

            {scope === 'floor_zone' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-700 ml-1">الدور:</span>
                {availableFloors.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSelectedFloor(f)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border transition ${
                      selectedFloor === f
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    دور {f}
                  </button>
                ))}
              </div>
            )}

            {(scope === 'zone' || scope === 'floor_zone') && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-700 ml-1">الجناح / الشقة / النطاق:</span>
                {(scope === 'floor_zone' ? activeZonesForSelectedFloor : allBuildingZones).map(
                  (zId) => (
                    <button
                      key={zId}
                      type="button"
                      onClick={() => setSelectedWing(zId)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border transition ${
                        selectedWing === zId
                          ? 'bg-purple-700 text-white border-purple-700'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      {getZoneNameAr(zId, true)}
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {/* Building-Scoped Custom Fixture Add Form Toggle & Panel */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">
              مرافق قسم ({activeCategory.nameAr}) — {selectedBuildingId}
              {scope === 'zone'
                ? ` • ${getZoneNameAr(selectedWing, true)}`
                : scope === 'floor_zone'
                ? ` • دور ${selectedFloor} • ${getZoneNameAr(selectedWing, true)}`
                : ' • كامل المبنى'}
            </span>
            <button
              type="button"
              onClick={() => setShowBuildingAddForm((prev) => !prev)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showBuildingAddForm ? 'إغلاق' : 'إضافة مرفق مخصّص لهذا النطاق'}</span>
            </button>
          </div>

          {showBuildingAddForm && (
            <form
              onSubmit={handleAddBuildingCustomFixture}
              className="bg-emerald-50/50 border-2 border-emerald-200 rounded-2xl p-4 flex flex-col gap-3 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <label className="font-bold text-slate-700">اسم المرفق المخصّص:</label>
                  <input
                    type="text"
                    value={bAddNameAr}
                    onChange={(e) => setBAddNameAr(e.target.value)}
                    placeholder="مثال: سخان إضافي، براد مياه، غسالة ملابس..."
                    required
                    className="bg-white border border-slate-300 rounded-xl p-2 text-slate-900 font-bold"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="font-bold text-slate-700">العدد في هذا النطاق:</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={bAddCount}
                    onChange={(e) => setBAddCount(Number(e.target.value) || 1)}
                    className="bg-white border border-slate-300 rounded-xl p-2 text-slate-900 font-bold"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DEFECT_TAGS.slice(0, 14).map((d) => {
                  const active = bAddDefects.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        setBAddDefects((prev) =>
                          active ? prev.filter((id) => id !== d.id) : [...prev, d.id]
                        )
                      }
                      className={`px-2 py-1 rounded-lg border text-[11px] font-bold ${
                        active
                          ? 'bg-amber-100 border-amber-300 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-600'
                      }`}
                    >
                      {d.labelAr}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                className="py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>إضافة وحفظ لهذا النطاق فقط</span>
              </button>
            </form>
          )}

          {/* Scoped Fixtures Editable Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200 font-bold">
                <tr>
                  <th className="p-3">المرفق</th>
                  <th className="p-3">الكود</th>
                  <th className="p-3">الافتراضي العام</th>
                  <th className="p-3">العدد المعتمد في هذا النطاق</th>
                  <th className="p-3 text-center">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800">
                {scopedFixtureRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6 text-center text-slate-500 font-bold">
                      لا توجد مرافق مسجلة في هذا النطاق الافتراضي — يمكنك إضافة مرفق مخصّص أعلاه.
                    </td>
                  </tr>
                ) : (
                  scopedFixtureRows.map((row) => (
                    <tr
                      key={row.typeCode}
                      className={row.hasScopeOverride ? 'bg-purple-50/40' : 'hover:bg-slate-50'}
                    >
                      <td className="p-3 font-bold text-slate-900">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{row.nameAr}</span>
                          {row.hasScopeOverride && (
                            <span className="px-2 py-0.5 rounded bg-purple-700 text-white text-[10px] font-bold">
                              مخصّص ({row.effectiveCount === 0 ? 'مخفي' : row.effectiveCount})
                            </span>
                          )}
                          {!row.hasScopeOverride && row.hasParentOverride && (
                            <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 text-[10px] font-bold">
                              موروث من تخصيص المبنى
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-mono font-bold text-blue-700">{row.typeCode}</td>
                      <td className="p-3 text-slate-600 font-bold">
                        {scope === 'building' ? row.globalWingSummary : `${row.globalCount}`}
                      </td>
                      <td className="p-3">
                        <div className="inline-flex items-center gap-1.5 bg-white border border-slate-300 rounded-xl p-1">
                          <button
                            type="button"
                            onClick={() =>
                              handleSetCountOverride(
                                row.typeCode,
                                row.nameAr,
                                Math.max(0, row.effectiveCount - 1)
                              )
                            }
                            className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700"
                            title="إنقاص العدد (0 لإخفاء المرفق)"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            value={row.effectiveCount}
                            onChange={(e) =>
                              handleSetCountOverride(
                                row.typeCode,
                                row.nameAr,
                                Number(e.target.value)
                              )
                            }
                            className="w-12 text-center font-mono font-black text-slate-900 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleSetCountOverride(
                                row.typeCode,
                                row.nameAr,
                                Math.min(20, row.effectiveCount + 1)
                              )
                            }
                            className="w-7 h-7 rounded-lg bg-blue-50 hover:bg-blue-100 flex items-center justify-center text-blue-700"
                            title="زيادة العدد"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        {row.hasScopeOverride ? (
                          <button
                            type="button"
                            onClick={() => handleClearSingleOverride(row.typeCode)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1"
                            title="استعادة العدد الافتراضي"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>استعادة الافتراضي</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-bold">افتراضي</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODE 2: GLOBAL DEFAULTS EDITOR (ALL 34 BUILDINGS) */}
      {editorMode === 'global' && activeCategory && (
        <div className="flex flex-col gap-4">
          {isAddingCategory && (
            <form
              onSubmit={handleAddCategorySubmit}
              className="bg-white p-5 rounded-2xl border-2 border-blue-300 shadow-md flex flex-col gap-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <FolderPlus className="w-4 h-4 text-blue-600" />
                  <span>إنشاء قسم مرافق عام جديد</span>
                </h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="اسم القسم بالعربية"
                  required
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900"
                />
                <input
                  type="text"
                  value={newCategoryCode}
                  onChange={(e) => setNewCategoryCode(e.target.value)}
                  placeholder="كود القسم (مثل: LND)"
                  required
                  maxLength={4}
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 font-mono uppercase text-slate-900"
                />
                <input
                  type="text"
                  value={newCategoryDesc}
                  onChange={(e) => setNewCategoryDesc(e.target.value)}
                  placeholder="وصف مختصر"
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900"
                />
              </div>
              <button
                type="submit"
                className="py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl"
              >
                حفظ وإنشاء القسم
              </button>
            </form>
          )}

          {isAddingGlobalFixture && (
            <form
              onSubmit={handleAddGlobalFixtureSubmit}
              className="bg-white p-5 rounded-2xl border-2 border-emerald-200 shadow-md flex flex-col gap-4 text-xs"
            >
              <h3 className="font-bold text-slate-900 text-sm">
                إضافة مرفق عام جديد إلى ({activeCategory.nameAr})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={newFixtureName}
                  onChange={(e) => setNewFixtureName(e.target.value)}
                  placeholder="اسم المرفق بالعربية"
                  required
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900"
                />
                <input
                  type="text"
                  value={newFixtureCode}
                  onChange={(e) => setNewFixtureCode(e.target.value)}
                  placeholder="كود المرفق (مثل: WSH)"
                  required
                  maxLength={5}
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 font-mono uppercase text-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={newFixtureCount}
                  onChange={(e) => setNewFixtureCount(Number(e.target.value) || 1)}
                  required
                  className="bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-slate-900 font-bold"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_STANDARD_ZONE_IDS.map((wId) => {
                  const isChecked = selectedGlobalWings.includes(wId);
                  return (
                    <button
                      key={wId}
                      type="button"
                      onClick={() =>
                        setSelectedGlobalWings((prev) =>
                          isChecked
                            ? prev.length > 1
                              ? prev.filter((x) => x !== wId)
                              : prev
                            : [...prev, wId]
                        )
                      }
                      className={`px-2.5 py-1 rounded-xl border text-xs font-bold ${
                        isChecked
                          ? 'bg-blue-50 border-blue-500 text-blue-700'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}
                    >
                      {getZoneNameAr(wId, true)}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DEFECT_TAGS.slice(0, 16).map((defect) => {
                  const isSelected = selectedGlobalDefects.includes(defect.id);
                  return (
                    <button
                      key={defect.id}
                      type="button"
                      onClick={() =>
                        setSelectedGlobalDefects((prev) =>
                          isSelected
                            ? prev.filter((d) => d !== defect.id)
                            : [...prev, defect.id]
                        )
                      }
                      className={`px-2 py-1 rounded-lg border text-[11px] ${
                        isSelected
                          ? 'bg-amber-100 border-amber-300 text-amber-900 font-bold'
                          : 'bg-slate-50 border-slate-200 text-slate-600'
                      }`}
                    >
                      {defect.labelAr}
                    </button>
                  );
                })}
              </div>
              <button
                type="submit"
                className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl"
              >
                حفظ وإضافة المرفق للقوالب العامة
              </button>
            </form>
          )}

          {/* Inline Edit Panel for Global Fixture Counts Across All 9 Zones */}
          {editingGlobalTypeCode && (
            <div className="bg-blue-50/60 border-2 border-blue-300 rounded-2xl p-4 flex flex-col gap-3 text-xs">
              <div className="flex items-center justify-between border-b border-blue-200 pb-2">
                <h4 className="font-bold text-blue-950 text-sm">
                  تعديل القالب العام للمرفق ({editingGlobalTypeCode})
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingGlobalTypeCode(null)}
                  className="p-1 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-bold text-slate-700">الاسم العربي:</label>
                <input
                  type="text"
                  value={editGlobalNameAr}
                  onChange={(e) => setEditGlobalNameAr(e.target.value)}
                  className="bg-white border border-slate-300 rounded-xl p-2 text-slate-900 font-bold"
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                {ALL_STANDARD_ZONE_IDS.map((zId) => (
                  <div
                    key={zId}
                    className="bg-white border border-slate-200 rounded-xl p-2 flex flex-col gap-1"
                  >
                    <span className="text-[11px] font-bold text-slate-700">
                      {getZoneNameAr(zId, true)} (W{zId})
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={editGlobalCountsByZone[zId] ?? 0}
                      onChange={(e) =>
                        setEditGlobalCountsByZone((prev) => ({
                          ...prev,
                          [zId]: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                        }))
                      }
                      className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 font-mono font-bold text-slate-900"
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleSaveGlobalFixtureEdit}
                  className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white rounded-xl font-bold flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>حفظ تعديل القالب العام سحابياً</span>
                </button>
              </div>
            </div>
          )}

          {/* Global Fixtures Table */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-sm">
            <div className="p-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700">
              <span>المرافق العامة المسجلة في ({activeCategory.nameAr})</span>
              <button
                type="button"
                onClick={() => {
                  if (confirm('استعادة جميع القوالب العامة إلى إعدادات النظام الافتراضية؟')) {
                    setCategories([...resetGlobalFacilitiesToDefault()]);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>استعادة القوالب الافتراضية</span>
              </button>
            </div>
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200 font-bold">
                <tr>
                  <th className="p-3">اسم المرفق</th>
                  <th className="p-3">الكود</th>
                  <th className="p-3">توزيع الأعداد حسب الجناح / النطاق</th>
                  <th className="p-3 text-center">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {Array.from(
                  new Set(
                    Object.values(activeCategory.wingTemplates)
                      .flat()
                      .map((t) => t.typeCode)
                  )
                ).map((tCode) => {
                  const sampleTmpl = Object.values(activeCategory.wingTemplates)
                    .flat()
                    .find((t) => t.typeCode === tCode);
                  if (!sampleTmpl) return null;

                  const activeZonesSummary = ALL_STANDARD_ZONE_IDS.map((z) => {
                    const found = activeCategory.wingTemplates[z]?.find(
                      (t) => t.typeCode === tCode
                    );
                    return found && found.count > 0
                      ? { zoneId: Number(z), count: found.count }
                      : null;
                  }).filter((x): x is { zoneId: number; count: number } => x !== null);

                  return (
                    <tr key={tCode} className="hover:bg-slate-50">
                      <td className="p-3 font-bold text-slate-900">{sampleTmpl.nameAr}</td>
                      <td className="p-3 font-mono text-blue-700 font-bold">{sampleTmpl.typeCode}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1">
                          {activeZonesSummary.map((z) => (
                            <span
                              key={z.zoneId}
                              className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-[11px] font-bold"
                            >
                              {getZoneNameAr(z.zoneId, true)}: {z.count}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => startEditingGlobalFixture(tCode)}
                            className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 transition"
                            title="تعديل أعداد وأسماء المرفق"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGlobalFixture(tCode, sampleTmpl.nameAr)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 transition"
                            title="حذف المرفق"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
