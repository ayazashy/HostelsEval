import test from 'node:test';
import assert from 'node:assert/strict';
import type { BuildingLeaderAuth, MaintenanceAuth, SiteMaintenanceConfig } from '../src/types/hostel.ts';
import {
  computeMaintenanceRemaining,
  isUserAllowedDuringMaintenance,
  normalizeSiteMaintenanceConfig,
  resolveCurrentUserRole,
} from '../src/utils/maintenanceGate.ts';

test('resolveCurrentUserRole resolves all 6 user roles accurately', () => {
  const leaderAuth: BuildingLeaderAuth = {
    buildingId: 'B14',
    leaderName: 'رائد B14',
    isAuthenticated: true,
  };
  const maintAuth: MaintenanceAuth = {
    role: 'maintenance',
    technicianName: 'فني صيانة',
    isAuthenticated: true,
  };
  const cleaningAuth: MaintenanceAuth = {
    role: 'cleaning',
    technicianName: 'فني نظافة',
    isAuthenticated: true,
  };
  const viewerAuth: MaintenanceAuth = {
    role: 'viewer',
    technicianName: 'مستعرض',
    isAuthenticated: true,
  };

  assert.equal(resolveCurrentUserRole(true, leaderAuth, maintAuth), 'admin');
  assert.equal(resolveCurrentUserRole(false, leaderAuth, null), 'building_leader');
  assert.equal(resolveCurrentUserRole(false, null, maintAuth), 'maintenance');
  assert.equal(resolveCurrentUserRole(false, null, cleaningAuth), 'cleaning');
  assert.equal(resolveCurrentUserRole(false, null, viewerAuth), 'viewer');
  assert.equal(resolveCurrentUserRole(false, null, null), 'public');
});

test('isUserAllowedDuringMaintenance enforces whitelist and always permits admin', () => {
  const disabledCfg: SiteMaintenanceConfig = {
    enabled: false,
    allowedRoles: ['admin'],
    expectedEndDate: '',
  };
  assert.equal(isUserAllowedDuringMaintenance(disabledCfg, 'public'), true);
  assert.equal(isUserAllowedDuringMaintenance(disabledCfg, 'maintenance'), true);

  const emptyRolesEnabledCfg: SiteMaintenanceConfig = {
    enabled: true,
    allowedRoles: [],
    expectedEndDate: '2026-12-08',
  };
  assert.equal(isUserAllowedDuringMaintenance(emptyRolesEnabledCfg, 'admin'), true);
  assert.equal(isUserAllowedDuringMaintenance(emptyRolesEnabledCfg, 'building_leader'), false);
  assert.equal(isUserAllowedDuringMaintenance(emptyRolesEnabledCfg, 'public'), false);

  const selectiveCfg: SiteMaintenanceConfig = {
    enabled: true,
    allowedRoles: ['admin', 'maintenance', 'viewer'],
    expectedEndDate: '2026-12-08',
  };
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'admin'), true);
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'maintenance'), true);
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'viewer'), true);
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'building_leader'), false);
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'cleaning'), false);
  assert.equal(isUserAllowedDuringMaintenance(selectiveCfg, 'public'), false);
});

test('normalizeSiteMaintenanceConfig preserves admin and filters invalid roles', () => {
  const normalized = normalizeSiteMaintenanceConfig({
    enabled: 1,
    allowedRoles: ['invalid_role', 'maintenance', 'public', 42],
    expectedEndDate: ' 2026-12-10 ',
    messageAr: '  صيانة مجدولة  ',
  });

  assert.equal(normalized.enabled, true);
  assert.deepEqual(normalized.allowedRoles, ['admin', 'maintenance', 'public']);
  assert.equal(normalized.expectedEndDate, '2026-12-10');
  assert.equal(normalized.messageAr, 'صيانة مجدولة');
});

test('computeMaintenanceRemaining formats YYYY/MM/DD in English numerals and computes days/hours/overdue', () => {
  const nowMorning = new Date(2026, 11, 6, 10, 0, 0, 0).getTime(); // Dec 6, 2026 10:00

  // Same day -> hours remaining until 23:59:59
  const sameDay = computeMaintenanceRemaining('2026-12-06', nowMorning);
  assert.equal(sameDay.hasTarget, true);
  assert.equal(sameDay.formattedDate, '2026/12/06');
  assert.equal(sameDay.isOverdue, false);
  assert.equal(sameDay.remainingHours, 14);
  assert.match(sameDay.summaryAr, /14 ساعة/);

  // 2 days remaining -> Dec 8, 2026
  const twoDays = computeMaintenanceRemaining('2026-12-08', nowMorning);
  assert.equal(twoDays.formattedDate, '2026/12/08');
  assert.equal(twoDays.remainingDays, 3); // ~2.58 days rounded up to 3 days
  assert.match(twoDays.summaryAr, /3 أيام/);

  // Same day start (23h 59m 59s remaining -> < 86,400,000 ms -> 24 hours)
  const dayStart = new Date(2026, 11, 8, 0, 0, 0, 0).getTime();
  const sameDayHours = computeMaintenanceRemaining('2026-12-08', dayStart);
  assert.equal(sameDayHours.remainingHours, 24);
  assert.equal(sameDayHours.summaryAr, 'متوقع الانتهاء خلال 24 ساعة');

  // Exact 24 hours (86,400,000 ms -> >= 1 day -> 1 day)
  const exactOneDayNow = new Date(2026, 11, 7, 10, 0, 0, 0).getTime();
  const exactOneDay = computeMaintenanceRemaining('2026-12-08T10:00:00', exactOneDayNow);
  assert.equal(exactOneDay.remainingDays, 1);
  assert.equal(exactOneDay.summaryAr, 'متوقع الانتهاء خلال يوم واحد');

  // Exact 2 days
  const dec7Start = new Date(2026, 11, 7, 0, 0, 0, 0).getTime();
  const exactTwoDays = computeMaintenanceRemaining('2026-12-08', dec7Start);
  assert.equal(exactTwoDays.remainingDays, 2);
  assert.equal(exactTwoDays.summaryAr, 'متوقع الانتهاء خلال يومين');

  // Exact 5 days
  const fiveDaysStart = new Date(2026, 11, 4, 0, 0, 0, 0).getTime();
  const fiveDays = computeMaintenanceRemaining('2026-12-08', fiveDaysStart);
  assert.equal(fiveDays.remainingDays, 5);
  assert.equal(fiveDays.summaryAr, 'متوقع الانتهاء خلال 5 أيام');

  // Overdue date
  const past = computeMaintenanceRemaining('2026-12-01', nowMorning);
  assert.equal(past.hasTarget, true);
  assert.equal(past.formattedDate, '2026/12/01');
  assert.equal(past.isOverdue, true);
  assert.equal(past.remainingDays, 0);
  assert.equal(past.summaryAr, 'جارٍ استكمال المراجعة النهائية وإعادة التشغيل قريباً');
});
