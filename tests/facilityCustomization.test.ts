import test from 'node:test';
import assert from 'node:assert/strict';
import type { BuildingStructure, FacilityCategoryConfig } from '../src/types/hostel.ts';
import {
  clearBuildingFixtureOverride,
  copyBuildingFacilityOverrides,
  countBuildingOverrides,
  deriveFloorTowersFromZones,
  getActiveZonesForFloor,
  resolveFacilityTemplatesForLocation,
  setBuildingFixtureOverride,
} from '../src/utils/facilityResolver.ts';

function makeBathroomCategory(): FacilityCategoryConfig {
  return {
    id: 'bathrooms',
    code: 'BTH',
    nameAr: 'دورات المياه والمراوش',
    nameEn: 'Bathrooms',
    iconName: 'Bath',
    descriptionAr: 'الحمامات',
    wingTemplates: {
      1: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 3, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'SHW', nameAr: 'مروش', nameEn: 'Shower', count: 3, iconName: 'ShowerHead', defaultDefectTags: ['leak'] },
        { typeCode: 'SNK', nameAr: 'مغسلة', nameEn: 'Sink', count: 3, iconName: 'Sink', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 1, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      2: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 3, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'SHW', nameAr: 'مروش', nameEn: 'Shower', count: 3, iconName: 'ShowerHead', defaultDefectTags: ['leak'] },
        { typeCode: 'SNK', nameAr: 'مغسلة', nameEn: 'Sink', count: 3, iconName: 'Sink', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 1, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      3: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 2, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 2, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      4: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 2, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 2, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      41: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 2, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 2, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      42: [
        { typeCode: 'TOI', nameAr: 'مرحاض', nameEn: 'Toilet', count: 2, iconName: 'Toilet', defaultDefectTags: ['leak'] },
        { typeCode: 'WHT', nameAr: 'سخان المياه', nameEn: 'Water Heater', count: 2, iconName: 'Flame', defaultDefectTags: ['cold_heater'] },
      ],
      5: [
        { typeCode: 'TOI', nameAr: 'حمام مكتب الإشراف', nameEn: 'Office Bath', count: 1, iconName: 'Toilet', defaultDefectTags: ['leak'] },
      ],
      6: [],
      7: [],
    },
  };
}

function makeKitchenCategory(): FacilityCategoryConfig {
  return {
    id: 'kitchens',
    code: 'KIT',
    nameAr: 'المطابخ',
    nameEn: 'Kitchens',
    iconName: 'Utensils',
    descriptionAr: 'المطابخ',
    wingTemplates: {
      1: [{ typeCode: 'SNK', nameAr: 'مجلى', nameEn: 'Sink', count: 1, iconName: 'Sink', defaultDefectTags: ['leak'] }],
      3: [
        { typeCode: 'SNK', nameAr: 'مجلى', nameEn: 'Sink', count: 1, iconName: 'Sink', defaultDefectTags: ['leak'] },
        { typeCode: 'BLC', nameAr: 'بلكونة المطبخ', nameEn: 'Balcony', count: 1, iconName: 'Grid', defaultDefectTags: ['broken'] },
      ],
      6: [],
      7: [],
    },
  };
}

function makeBaseStructure(buildingId: string): BuildingStructure {
  return {
    buildingId,
    floorsCount: 5,
    floorTowers: {
      1: [1, 2, 3, 4],
      2: [1, 2, 3, 4],
      3: [1, 2, 3, 4],
      4: [1, 2, 3, 4],
      5: [1, 2],
    },
  };
}

test('Test 1: B05 2-Water-Heaters scenario updates B05 wings cleanly without polluting Office/Corridors/Roof or B14', () => {
  const bth = makeBathroomCategory();
  const b05Base = makeBaseStructure('B05');
  const b14Base = makeBaseStructure('B14');

  const b05Custom = setBuildingFixtureOverride(b05Base, {
    scope: 'building',
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 2 },
  });

  // B05 Wings 1, 2, 3, 4, Apt 1 (41), Apt 2 (42) all get 2 heaters
  for (const w of [1, 2, 3, 4, 41, 42]) {
    const resolved = resolveFacilityTemplatesForLocation({
      category: bth,
      floor: w >= 41 ? 1 : 2,
      wingId: w,
      structure: b05Custom,
    });
    const wht = resolved.find((t) => t.typeCode === 'WHT');
    assert.equal(wht?.count, 2, `Expected WHT=2 in B05 zone ${w}`);
  }

  // Supervision Office (5), Corridors (6), and Roof (7) must NOT have WHT injected!
  for (const commonZone of [5, 6, 7]) {
    const resolved = resolveFacilityTemplatesForLocation({
      category: bth,
      floor: 1,
      wingId: commonZone,
      structure: b05Custom,
    });
    assert.equal(
      resolved.some((t) => t.typeCode === 'WHT'),
      false,
      `Non-custom override must NOT inject WHT into zone ${commonZone}`
    );
  }

  // B14 remains untouched at default counts (W1=1, W3=2)
  const b14W1 = resolveFacilityTemplatesForLocation({
    category: bth,
    floor: 2,
    wingId: 1,
    structure: b14Base,
  });
  const b14W3 = resolveFacilityTemplatesForLocation({
    category: bth,
    floor: 2,
    wingId: 3,
    structure: b14Base,
  });
  assert.equal(b14W1.find((t) => t.typeCode === 'WHT')?.count, 1);
  assert.equal(b14W3.find((t) => t.typeCode === 'WHT')?.count, 2);
});

test('Test 2: 4-level override precedence (byFloorZone > byZone > byBuilding > global) & clear revert', () => {
  const bth = makeBathroomCategory();
  let b05 = makeBaseStructure('B05');

  b05 = setBuildingFixtureOverride(b05, {
    scope: 'building',
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 2 },
  });
  b05 = setBuildingFixtureOverride(b05, {
    scope: 'zone',
    wingId: 1,
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 3 },
  });
  b05 = setBuildingFixtureOverride(b05, {
    scope: 'floor_zone',
    floor: 3,
    wingId: 1,
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 4 },
  });

  assert.equal(countBuildingOverrides(b05), 3);

  // Floor 3 Wing 1 -> floor_zone wins (4)
  assert.equal(
    resolveFacilityTemplatesForLocation({ category: bth, floor: 3, wingId: 1, structure: b05 })
      .find((t) => t.typeCode === 'WHT')?.count,
    4
  );
  // Floor 2 Wing 1 -> zone wins (3)
  assert.equal(
    resolveFacilityTemplatesForLocation({ category: bth, floor: 2, wingId: 1, structure: b05 })
      .find((t) => t.typeCode === 'WHT')?.count,
    3
  );
  // Floor 2 Wing 2 -> building wins (2)
  assert.equal(
    resolveFacilityTemplatesForLocation({ category: bth, floor: 2, wingId: 2, structure: b05 })
      .find((t) => t.typeCode === 'WHT')?.count,
    2
  );

  // Clear Floor 3 Wing 1 override -> falls back cleanly to Zone (3)
  b05 = clearBuildingFixtureOverride(b05, {
    scope: 'floor_zone',
    floor: 3,
    wingId: 1,
    categoryCode: 'BTH',
    typeCode: 'WHT',
  });
  assert.equal(
    resolveFacilityTemplatesForLocation({ category: bth, floor: 3, wingId: 1, structure: b05 })
      .find((t) => t.typeCode === 'WHT')?.count,
    3
  );
  assert.equal(countBuildingOverrides(b05), 2);
});

test('Test 3: Setting count=0 cleanly hides/removes a fixture from a specific building wing', () => {
  const kit = makeKitchenCategory();
  let b05 = makeBaseStructure('B05');
  b05 = setBuildingFixtureOverride(b05, {
    scope: 'zone',
    wingId: 3,
    categoryCode: 'KIT',
    override: { typeCode: 'BLC', count: 0 },
  });

  const w3 = resolveFacilityTemplatesForLocation({
    category: kit,
    floor: 2,
    wingId: 3,
    structure: b05,
  });
  assert.equal(w3.some((t) => t.typeCode === 'BLC'), false);
  assert.equal(w3.find((t) => t.typeCode === 'SNK')?.count, 1);
});

test('Test 4: Custom-added facility scoped to B05 Wing 1 appears only in B05 Wing 1', () => {
  const kit = makeKitchenCategory();
  let b05 = makeBaseStructure('B05');
  const b14 = makeBaseStructure('B14');

  b05 = setBuildingFixtureOverride(b05, {
    scope: 'zone',
    wingId: 1,
    categoryCode: 'KIT',
    override: {
      typeCode: 'WCL',
      nameAr: 'براد مياه',
      nameEn: 'Water Cooler',
      count: 2,
      isCustomAdded: true,
    },
  });

  const b05W1 = resolveFacilityTemplatesForLocation({ category: kit, floor: 2, wingId: 1, structure: b05 });
  const b05W2 = resolveFacilityTemplatesForLocation({ category: kit, floor: 2, wingId: 2, structure: b05 });
  const b14W1 = resolveFacilityTemplatesForLocation({ category: kit, floor: 2, wingId: 1, structure: b14 });

  assert.equal(b05W1.find((t) => t.typeCode === 'WCL')?.count, 2);
  assert.equal(b05W2.some((t) => t.typeCode === 'WCL'), false);
  assert.equal(b14W1.some((t) => t.typeCode === 'WCL'), false);
});

test('Test 5: Custom per-floor zones (floorZones) and deriveFloorTowersFromZones preserve flexibility & backward compatibility', () => {
  const legacyStruct = makeBaseStructure('B14');
  // Legacy fallback: Floor 1 maps Wing 4 -> [41, 42] + adds [5, 6, 7]
  assert.deepEqual(getActiveZonesForFloor(legacyStruct, 1), [1, 2, 3, 41, 42, 5, 6, 7]);
  // Floor 2 legacy fallback: [1, 2, 3, 4, 6, 7]
  assert.deepEqual(getActiveZonesForFloor(legacyStruct, 2), [1, 2, 3, 4, 6, 7]);

  // Explicit custom floorZones: e.g. Floor 1 has Wing 4 directly instead of 41/42, and only Floor 5 has Roof (7)
  const customStruct: BuildingStructure = {
    ...legacyStruct,
    floorZones: {
      1: [1, 2, 3, 4, 5, 6],
      5: [1, 2, 6, 7],
    },
  };
  assert.deepEqual(getActiveZonesForFloor(customStruct, 1), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(getActiveZonesForFloor(customStruct, 5), [1, 2, 6, 7]);
  assert.deepEqual(deriveFloorTowersFromZones([1, 2, 41, 42, 5, 6]), [1, 2, 4]);
});

test('Test 6: Copying B05 overrides onto B06 creates an isolated deep clone', () => {
  let b05 = makeBaseStructure('B05');
  b05 = setBuildingFixtureOverride(b05, {
    scope: 'building',
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 2 },
  });

  const b06Base = makeBaseStructure('B06');
  let b06 = copyBuildingFacilityOverrides(b05, b06Base, false);

  assert.equal(countBuildingOverrides(b06), 1);
  assert.equal(b06.facilityOverrides?.byBuilding?.BTH?.WHT?.count, 2);

  // Mutate B06 independently -> B05 must remain 2
  b06 = setBuildingFixtureOverride(b06, {
    scope: 'building',
    categoryCode: 'BTH',
    override: { typeCode: 'WHT', count: 3 },
  });
  assert.equal(b05.facilityOverrides?.byBuilding?.BTH?.WHT?.count, 2);
  assert.equal(b06.facilityOverrides?.byBuilding?.BTH?.WHT?.count, 3);
});
