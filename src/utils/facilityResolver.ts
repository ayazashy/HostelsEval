// ============================================================================
// Pure Per-Building, Per-Zone & Per-Floor Facility Resolution Engine
// Zero browser/Firebase/Vite-env runtime dependencies (Node & Browser compatible)
// ============================================================================

import type {
  BuildingFacilityOverrides,
  BuildingFixtureOverride,
  BuildingStructure,
  FacilityCategoryConfig,
  FixtureTemplate,
} from '../types/hostel.ts';

export const ALL_STANDARD_ZONE_IDS = [1, 2, 3, 4, 41, 42, 5, 6, 7] as const;
const RESIDENTIAL_WING_ZONE_SET = new Set<number>([1, 2, 3, 4, 41, 42]);

/**
 * Returns the active zone IDs for a given building and floor.
 * If `structure.floorZones[floor]` is explicitly configured, returns that exact list.
 * Otherwise falls back to standard rules from `structure.floorTowers[floor] || [1, 2, 3, 4]`.
 */
export function getActiveZonesForFloor(
  structure: BuildingStructure | undefined,
  floor: number
): number[] {
  const explicitZones = structure?.floorZones?.[floor];
  if (Array.isArray(explicitZones) && explicitZones.length > 0) {
    return Array.from(new Set(explicitZones.map(Number)));
  }

  const baseTowers = structure?.floorTowers?.[floor] || [1, 2, 3, 4];
  const zones: number[] = [];
  for (const t of baseTowers) {
    if (floor === 1 && t === 4) {
      zones.push(41, 42);
    } else {
      zones.push(t);
    }
  }
  if (floor === 1) {
    zones.push(5); // Supervision Office on Floor 1
  }
  zones.push(6); // Halls, Corridors, Stairs & Elevators
  zones.push(7); // Roof & Exterior
  return Array.from(new Set(zones));
}

/**
 * Extracts active structural tower numbers `[1..4]` from a floor's zone IDs
 * (mapping Apartments 41 / 42 back to Tower 4 for 3D viewer & sector matrix sync).
 */
export function deriveFloorTowersFromZones(zones: number[]): number[] {
  const towers = new Set<number>();
  for (const z of zones) {
    if (z >= 1 && z <= 4) {
      towers.add(z);
    } else if (z === 41 || z === 42) {
      towers.add(4);
    }
  }
  if (towers.size === 0) {
    return [1];
  }
  return Array.from(towers).sort((a, b) => a - b);
}

function getBaseTemplatesForZone(
  category: FacilityCategoryConfig,
  wingId: number
): FixtureTemplate[] {
  const rawList =
    category.wingTemplates?.[wingId] !== undefined
      ? category.wingTemplates[wingId]
      : category.wingTemplates?.[1] || [];
  return Array.isArray(rawList)
    ? rawList.map((t) => ({
        ...t,
        defaultDefectTags: Array.isArray(t.defaultDefectTags) ? [...t.defaultDefectTags] : [],
      }))
    : [];
}

function applyOverrideLayer(
  list: FixtureTemplate[],
  overrideMap: Record<string, BuildingFixtureOverride> | undefined,
  allowInjectIfMissing: boolean,
  isBuildingScopeCustomAllowed: boolean
): void {
  if (!overrideMap || typeof overrideMap !== 'object') return;

  for (const ov of Object.values(overrideMap)) {
    if (!ov || !ov.typeCode) continue;
    const codeUpper = ov.typeCode.toUpperCase();
    const existingIdx = list.findIndex((t) => t.typeCode.toUpperCase() === codeUpper);

    if (existingIdx >= 0) {
      const current = list[existingIdx];
      list[existingIdx] = {
        ...current,
        count: typeof ov.count === 'number' ? ov.count : current.count,
        nameAr: ov.nameAr?.trim() ? ov.nameAr.trim() : current.nameAr,
        nameEn: ov.nameEn?.trim() ? ov.nameEn.trim() : current.nameEn,
        iconName: ov.iconName || current.iconName,
        defaultDefectTags:
          Array.isArray(ov.defaultDefectTags) && ov.defaultDefectTags.length > 0
            ? [...ov.defaultDefectTags]
            : current.defaultDefectTags,
      };
    } else if (
      typeof ov.count === 'number' &&
      ov.count > 0 &&
      (allowInjectIfMissing || (ov.isCustomAdded && isBuildingScopeCustomAllowed))
    ) {
      list.push({
        typeCode: codeUpper,
        nameAr: ov.nameAr?.trim() || codeUpper,
        nameEn: ov.nameEn?.trim() || ov.nameAr?.trim() || codeUpper,
        count: ov.count,
        iconName: ov.iconName || 'Sparkles',
        defaultDefectTags:
          Array.isArray(ov.defaultDefectTags) && ov.defaultDefectTags.length > 0
            ? [...ov.defaultDefectTags]
            : ['broken', 'leak', 'rust'],
      });
    }
  }
}

/**
 * Resolves exact FixtureTemplates for a specific `(building structure, floor, wingId, category)`.
 * Precedence order (lowest to highest):
 * 1. Global template (`category.wingTemplates[wingId]` or `[1]`)
 * 2. `structure.facilityOverrides.byBuilding[categoryCode]`
 * 3. `structure.facilityOverrides.byZone["W{wingId}"][categoryCode]`
 * 4. `structure.facilityOverrides.byFloorZone["F{floor}-W{wingId}"][categoryCode]`
 * Filters out any template with final `count <= 0`.
 */
export function resolveFacilityTemplatesForLocation(params: {
  category: FacilityCategoryConfig;
  floor: number;
  wingId: number;
  structure?: BuildingStructure;
}): FixtureTemplate[] {
  const { category, floor, wingId, structure } = params;
  const result = getBaseTemplatesForZone(category, wingId);

  const overrides = structure?.facilityOverrides;
  if (!overrides) {
    return result.filter((t) => t.count > 0);
  }

  const catCode = category.code;
  const isResidentialZone = RESIDENTIAL_WING_ZONE_SET.has(Number(wingId));

  // Layer 1: Building-wide overrides (do NOT inject non-custom fixtures into W5/W6/W7)
  applyOverrideLayer(
    result,
    overrides.byBuilding?.[catCode],
    false,
    isResidentialZone
  );

  // Layer 2: Specific Zone / Wing / Suite across all floors of this building
  const zoneKey = `W${wingId}`;
  applyOverrideLayer(result, overrides.byZone?.[zoneKey]?.[catCode], true, true);

  // Layer 3: Specific Floor + Zone / Wing / Suite
  const floorZoneKey = `F${floor}-W${wingId}`;
  applyOverrideLayer(
    result,
    overrides.byFloorZone?.[floorZoneKey]?.[catCode],
    true,
    true
  );

  return result.filter((t) => t.count > 0);
}

function cloneOverrides(
  raw?: BuildingFacilityOverrides
): BuildingFacilityOverrides {
  if (!raw || typeof raw !== 'object') return {};
  return JSON.parse(JSON.stringify(raw)) as BuildingFacilityOverrides;
}

/**
 * Sets a single override entry on a BuildingStructure immutably.
 */
export function setBuildingFixtureOverride(
  structure: BuildingStructure,
  params: {
    scope: 'building' | 'zone' | 'floor_zone';
    floor?: number;
    wingId?: number;
    categoryCode: string;
    override: BuildingFixtureOverride;
  }
): BuildingStructure {
  const nextOverrides = cloneOverrides(structure.facilityOverrides);
  const catCode = params.categoryCode.toUpperCase();
  const typeCode = params.override.typeCode.toUpperCase();
  const cleanOverride: BuildingFixtureOverride = {
    ...params.override,
    typeCode,
    count: Math.max(0, Math.min(20, Math.round(Number(params.override.count) || 0))),
  };

  if (params.scope === 'building') {
    if (!nextOverrides.byBuilding) nextOverrides.byBuilding = {};
    if (!nextOverrides.byBuilding[catCode]) nextOverrides.byBuilding[catCode] = {};
    nextOverrides.byBuilding[catCode][typeCode] = cleanOverride;
  } else if (params.scope === 'zone') {
    const zoneKey = `W${params.wingId ?? 1}`;
    if (!nextOverrides.byZone) nextOverrides.byZone = {};
    if (!nextOverrides.byZone[zoneKey]) nextOverrides.byZone[zoneKey] = {};
    if (!nextOverrides.byZone[zoneKey][catCode]) nextOverrides.byZone[zoneKey][catCode] = {};
    nextOverrides.byZone[zoneKey][catCode][typeCode] = cleanOverride;
  } else {
    const floorZoneKey = `F${params.floor ?? 1}-W${params.wingId ?? 1}`;
    if (!nextOverrides.byFloorZone) nextOverrides.byFloorZone = {};
    if (!nextOverrides.byFloorZone[floorZoneKey]) nextOverrides.byFloorZone[floorZoneKey] = {};
    if (!nextOverrides.byFloorZone[floorZoneKey][catCode]) {
      nextOverrides.byFloorZone[floorZoneKey][catCode] = {};
    }
    nextOverrides.byFloorZone[floorZoneKey][catCode][typeCode] = cleanOverride;
  }

  return {
    ...structure,
    facilityOverrides: nextOverrides,
    updatedAt: new Date().toISOString(),
  };
}

function pruneEmptyOverrides(ov: BuildingFacilityOverrides): BuildingFacilityOverrides | undefined {
  if (ov.byBuilding) {
    for (const cKey of Object.keys(ov.byBuilding)) {
      if (Object.keys(ov.byBuilding[cKey]).length === 0) delete ov.byBuilding[cKey];
    }
    if (Object.keys(ov.byBuilding).length === 0) delete ov.byBuilding;
  }
  if (ov.byZone) {
    for (const zKey of Object.keys(ov.byZone)) {
      for (const cKey of Object.keys(ov.byZone[zKey])) {
        if (Object.keys(ov.byZone[zKey][cKey]).length === 0) delete ov.byZone[zKey][cKey];
      }
      if (Object.keys(ov.byZone[zKey]).length === 0) delete ov.byZone[zKey];
    }
    if (Object.keys(ov.byZone).length === 0) delete ov.byZone;
  }
  if (ov.byFloorZone) {
    for (const fzKey of Object.keys(ov.byFloorZone)) {
      for (const cKey of Object.keys(ov.byFloorZone[fzKey])) {
        if (Object.keys(ov.byFloorZone[fzKey][cKey]).length === 0) {
          delete ov.byFloorZone[fzKey][cKey];
        }
      }
      if (Object.keys(ov.byFloorZone[fzKey]).length === 0) delete ov.byFloorZone[fzKey];
    }
    if (Object.keys(ov.byFloorZone).length === 0) delete ov.byFloorZone;
  }

  if (!ov.byBuilding && !ov.byZone && !ov.byFloorZone) {
    return undefined;
  }
  return ov;
}

/**
 * Removes a single override entry on a BuildingStructure immutably, reverting to parent/global defaults.
 */
export function clearBuildingFixtureOverride(
  structure: BuildingStructure,
  params: {
    scope: 'building' | 'zone' | 'floor_zone';
    floor?: number;
    wingId?: number;
    categoryCode: string;
    typeCode: string;
  }
): BuildingStructure {
  const nextOverrides = cloneOverrides(structure.facilityOverrides);
  const catCode = params.categoryCode.toUpperCase();
  const typeCode = params.typeCode.toUpperCase();

  if (params.scope === 'building' && nextOverrides.byBuilding?.[catCode]) {
    delete nextOverrides.byBuilding[catCode][typeCode];
  } else if (params.scope === 'zone') {
    const zoneKey = `W${params.wingId ?? 1}`;
    if (nextOverrides.byZone?.[zoneKey]?.[catCode]) {
      delete nextOverrides.byZone[zoneKey][catCode][typeCode];
    }
  } else if (params.scope === 'floor_zone') {
    const floorZoneKey = `F${params.floor ?? 1}-W${params.wingId ?? 1}`;
    if (nextOverrides.byFloorZone?.[floorZoneKey]?.[catCode]) {
      delete nextOverrides.byFloorZone[floorZoneKey][catCode][typeCode];
    }
  }

  return {
    ...structure,
    facilityOverrides: pruneEmptyOverrides(nextOverrides),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Deep-clones `source.facilityOverrides` (and optionally floor/zone layout) onto `target`.
 */
export function copyBuildingFacilityOverrides(
  source: BuildingStructure,
  target: BuildingStructure,
  includeFloorLayout: boolean = false
): BuildingStructure {
  const copiedOverrides = source.facilityOverrides
    ? cloneOverrides(source.facilityOverrides)
    : undefined;

  const base: BuildingStructure = {
    ...target,
    facilityOverrides: copiedOverrides,
    updatedAt: new Date().toISOString(),
  };

  if (includeFloorLayout) {
    base.floorsCount = source.floorsCount;
    base.floorTowers = JSON.parse(JSON.stringify(source.floorTowers || {}));
    base.floorZones = source.floorZones
      ? JSON.parse(JSON.stringify(source.floorZones))
      : undefined;
  }

  return base;
}

/**
 * Counts all active custom facility override entries configured on a building.
 */
export function countBuildingOverrides(structure?: BuildingStructure): number {
  const ov = structure?.facilityOverrides;
  if (!ov) return 0;

  let total = 0;
  if (ov.byBuilding) {
    for (const catMap of Object.values(ov.byBuilding)) {
      total += Object.keys(catMap || {}).length;
    }
  }
  if (ov.byZone) {
    for (const zoneMap of Object.values(ov.byZone)) {
      for (const catMap of Object.values(zoneMap || {})) {
        total += Object.keys(catMap || {}).length;
      }
    }
  }
  if (ov.byFloorZone) {
    for (const fzMap of Object.values(ov.byFloorZone)) {
      for (const catMap of Object.values(fzMap || {})) {
        total += Object.keys(catMap || {}).length;
      }
    }
  }
  return total;
}
