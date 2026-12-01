// ============================================================================
// محرر هيكلية المباني والأدوار والأبراج (Building Structure & Towers Editor)
// يتيح للمشرف تعديل عدد الأدوار وعدد الأبراج المفعلة في كل دور لكل مبنى
// ============================================================================

import React, { useState, useEffect } from 'react';
import { BUILDINGS_CONFIG } from '../../config/buildings';
import {
  getBuildingStructure,
  saveBuildingStructure,
  resetBuildingStructure,
} from '../../utils/buildingStructureStore';
import { getZoneNameAr } from '../../config/facilityTemplates';
import {
  ALL_STANDARD_ZONE_IDS,
  deriveFloorTowersFromZones,
  getActiveZonesForFloor,
} from '../../utils/facilityResolver';
import { BuildingStructure } from '../../types/hostel';
import {
  Building2,
  Save,
  RotateCcw,
  Check,
  Layers,
  CheckSquare,
  Square,
  Cloud,
  Sliders,
} from 'lucide-react';

interface BuildingStructureEditorProps {
  onCustomizeBuildingFacilities?: (buildingId: string) => void;
}

export const BuildingStructureEditor: React.FC<BuildingStructureEditorProps> = ({
  onCustomizeBuildingFacilities,
}) => {
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>('B14');
  const [structure, setStructure] = useState<BuildingStructure>(() =>
    getBuildingStructure('B14')
  );
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'cloud_synced' | 'local_only'>(
    'idle'
  );

  useEffect(() => {
    const handleCloudUpdate = (e: any) => {
      if (e?.detail?.fromCloud) {
        setStructure(getBuildingStructure(selectedBuildingId));
      }
    };
    window.addEventListener('hostels_structure_updated', handleCloudUpdate);
    return () => window.removeEventListener('hostels_structure_updated', handleCloudUpdate);
  }, [selectedBuildingId]);

  const handleSelectBuilding = (bId: string) => {
    setSelectedBuildingId(bId);
    setStructure(getBuildingStructure(bId));
    setSaveStatus('idle');
  };

  const handleFloorsCountChange = (newCount: number) => {
    const updatedTowers = { ...structure.floorTowers };
    const updatedZones = { ...(structure.floorZones || {}) };
    for (let f = 1; f <= newCount; f++) {
      if (!updatedTowers[f] || updatedTowers[f].length === 0) {
        // Default: Floor 5 has [1, 2], other floors have [1, 2, 3, 4]
        updatedTowers[f] = f === 5 ? [1, 2] : [1, 2, 3, 4];
      }
      if (!updatedZones[f] || updatedZones[f].length === 0) {
        updatedZones[f] = getActiveZonesForFloor(
          { ...structure, floorTowers: updatedTowers, floorZones: updatedZones },
          f
        );
      }
    }
    setStructure({
      ...structure,
      floorsCount: newCount,
      floorTowers: updatedTowers,
      floorZones: updatedZones,
    });
    setSaveStatus('idle');
  };

  const handleToggleZone = (floorNum: number, zoneId: number) => {
    const currentZones = getActiveZonesForFloor(structure, floorNum);
    let nextZones: number[];

    if (currentZones.includes(zoneId)) {
      if (currentZones.length === 1) {
        alert('يجب أن يحتوي كل دور على نطاق واحد نشط على الأقل');
        return;
      }
      nextZones = currentZones.filter((id) => id !== zoneId);
    } else {
      nextZones = ALL_STANDARD_ZONE_IDS.filter(
        (id) => id === zoneId || currentZones.includes(id)
      );
    }

    const derivedTowers = deriveFloorTowersFromZones(nextZones);

    setStructure({
      ...structure,
      floorTowers: {
        ...structure.floorTowers,
        [floorNum]: derivedTowers,
      },
      floorZones: {
        ...(structure.floorZones || {}),
        [floorNum]: nextZones,
      },
    });
    setSaveStatus('idle');
  };

  const handleSave = async () => {
    setSaveStatus('saving');
    const res = await saveBuildingStructure(selectedBuildingId, structure, true);
    setSaveStatus(res.cloudSynced ? 'cloud_synced' : 'local_only');
    setTimeout(() => setSaveStatus('idle'), 3500);
  };

  const handleReset = () => {
    if (confirm(`إعادة تعيين هيكلية المبنى ${selectedBuildingId} إلى الإعدادات الافتراضية؟`)) {
      const def = resetBuildingStructure(selectedBuildingId, true);
      setStructure(def);
      setSaveStatus('cloud_synced');
      setTimeout(() => setSaveStatus('idle'), 3500);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">
              هيكل المباني (عدد الأدوار والأجنحة في كل دور)
            </h3>
            <p className="text-xs text-slate-500">
              يُحفظ سحابياً في Firebase وينعكس مباشرة لدى جميع رواد المباني والأجهزة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onCustomizeBuildingFacilities && (
            <button
              type="button"
              onClick={() => onCustomizeBuildingFacilities(selectedBuildingId)}
              className="px-3 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>تخصيص أعداد المرافق لـ {selectedBuildingId}</span>
            </button>
          )}
          {saveStatus === 'cloud_synced' && (
            <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 flex items-center gap-1.5 animate-in fade-in">
              <Cloud className="w-4 h-4 text-emerald-600" />
              <span>تم الحفظ والمزامنة سحابياً</span>
            </span>
          )}
          {saveStatus === 'local_only' && (
            <span className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-200 flex items-center gap-1.5 animate-in fade-in">
              <Check className="w-4 h-4" />
              <span>حُفظ محلياً</span>
            </span>
          )}

          <button
            onClick={handleReset}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
            title="استعادة الإعدادات الافتراضية للمبنى"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>

          <button
            onClick={handleSave}
            disabled={saveStatus === 'saving'}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm"
          >
            <Save className="w-4 h-4" />
            <span>{saveStatus === 'saving' ? 'جاري الحفظ سحابياً...' : 'حفظ سحابياً'}</span>
          </button>
        </div>
      </div>

      {/* Building Selector Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
        <div className="flex items-center gap-3">
          <label className="text-xs font-bold text-slate-700">المبنى المراد تعديل هيكلته:</label>
          <select
            value={selectedBuildingId}
            onChange={(e) => handleSelectBuilding(e.target.value)}
            className="bg-white border border-slate-300 text-slate-900 text-xs rounded-xl px-3 py-2 font-bold focus:outline-none focus:border-blue-500 cursor-pointer shadow-sm"
          >
            {BUILDINGS_CONFIG.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr} ({b.id})
              </option>
            ))}
          </select>
        </div>

        {/* Floors Count Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-700">إجمالي عدد الأدوار:</span>
          <div className="flex flex-wrap items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-sm">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((num) => (
              <button
                key={num}
                onClick={() => handleFloorsCountChange(num)}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                  structure.floorsCount === num
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Floor & Towers Matrix */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-blue-600" />
            <span>الأجنحة والشقق والمرافق المشتركة المتاحة في كل دور ({selectedBuildingId}):</span>
          </span>
          <span className="text-xs text-slate-500">
            فعّل أو عطّل أي جناح أو شقة أو نطاق خدمي في كل دور
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: structure.floorsCount }, (_, i) => i + 1).map((floorNum) => {
            const activeZones = getActiveZonesForFloor(structure, floorNum);
            const isFloor5 = floorNum === 5;

            return (
              <div
                key={floorNum}
                className={`p-4 rounded-2xl border transition shadow-sm flex flex-col gap-3 ${
                  isFloor5
                    ? 'bg-amber-50/40 border-amber-300'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900">
                      الدور {floorNum}
                    </span>
                    {isFloor5 && (
                      <span className="text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                        دور جزئي
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-500">
                    {activeZones.length} نطاق نشط
                  </span>
                </div>

                {/* Residential Wings / Apartments + Common Zones */}
                <div className="grid grid-cols-2 gap-1.5">
                  {ALL_STANDARD_ZONE_IDS.map((zoneId) => {
                    const isActive = activeZones.includes(zoneId);
                    const isSpecial = zoneId >= 5;

                    return (
                      <button
                        key={zoneId}
                        type="button"
                        onClick={() => handleToggleZone(floorNum, zoneId)}
                        className={`p-2 rounded-xl border text-right transition flex items-center justify-between gap-1 ${
                          isActive
                            ? isSpecial
                              ? 'bg-purple-50 border-purple-400 text-purple-900 font-bold'
                              : 'bg-blue-50 border-blue-400 text-blue-900 font-bold'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          {isActive ? (
                            <CheckSquare className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                          )}
                          <span className="text-[11px]">
                            {getZoneNameAr(zoneId, true)}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono px-1 py-0.5 rounded bg-white border border-slate-200 shrink-0">
                          W{zoneId}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
