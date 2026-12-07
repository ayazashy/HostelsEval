import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BuildingInfo,
  FacilityMediaVaultDoc,
  FixtureEvaluation,
} from '../src/types/hostel.ts';
import {
  buildComprehensiveReport,
  buildReportCsv,
  buildStandaloneHtmlReport,
  canRoleOpenOfficialReports,
  createDefaultReportConfig,
  extractVaultPhotosForReport,
  resolveDateWindow,
} from '../src/utils/reportEngine.ts';
import {
  buildInstitutionalReportDocument,
  formatArabicDays,
  formatArabicHours,
} from '../src/utils/reportDocumentBuilder.ts';

function makeBuilding(num: number): BuildingInfo {
  const id = `B${String(num).padStart(2, '0')}`;
  return {
    id,
    number: num,
    nameAr: `مبنى ${num}`,
    floorsCount: 5,
    wingsCount: 4,
    stats: {
      totalEvaluations: 0,
      criticalIssues: 0,
      warningIssues: 0,
      waterLeaks: 0,
      activeDefectsCount: 0,
    },
  };
}

function makeEval(
  buildingNum: number,
  idx: number,
  overrides: Partial<FixtureEvaluation> = {}
): FixtureEvaluation {
  const bId = `B${String(buildingNum).padStart(2, '0')}`;
  return {
    id: `${bId}-W1-F1-BTH-SHW-0${idx}`,
    buildingId: bId,
    wingId: 1,
    floor: 1,
    categoryCode: 'BTH',
    fixtureTypeCode: 'SHW',
    fixtureIndex: idx,
    status: 'broken',
    defects: ['plm_shower_leak'],
    rating: 2,
    hasPhoto: true,
    mediaCount: 1,
    inspectorName: '=CMD|"/C calc"',
    updatedAt: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}

test('resolveDateWindow computes accurate custom & preset bounds and previous comparison window', () => {
  const now = new Date('2026-12-07T10:00:00.000Z');
  const custom = resolveDateWindow('custom', '2026-12-01', '2026-12-05', now);
  assert.equal(custom.rangeText, '2026/12/01 - 2026/12/05');
  assert.ok(custom.startMs !== null && custom.endMs !== null);
  assert.ok(custom.prevStartMs !== null && custom.prevEndMs !== null);
  assert.ok(custom.prevEndMs < custom.startMs);

  // Reversed custom dates are normalized gracefully
  const reversed = resolveDateWindow('custom', '2026-12-10', '2026-12-02', now);
  assert.ok(reversed.startMs! <= reversed.endMs!);

  const allWin = resolveDateWindow('all', undefined, undefined, now);
  assert.equal(allWin.startMs, null);
  assert.equal(allWin.endMs, null);
});

test('buildComprehensiveReport performs ZERO truncation across >12 buildings and >20 critical photo fixtures', () => {
  const buildings = Array.from({ length: 16 }, (_, i) => makeBuilding(i + 1));
  const evaluations: FixtureEvaluation[] = [];

  // Create 20 broken evaluations across 16 buildings (would have been truncated at 8 buildings & 12 items before)
  for (let i = 1; i <= 20; i++) {
    const bNum = ((i - 1) % 16) + 1;
    evaluations.push(
      makeEval(bNum, i, {
        updatedAt: '2026-12-04T08:00:00.000Z',
        maintenanceTicket: {
          status: i % 2 === 0 ? 'verified_closed' : 'open',
          registeredAt: '2026-12-04T10:00:00.000Z',
          closedAt: i % 2 === 0 ? '2026-12-04T16:00:00.000Z' : undefined,
          verifiedAt: i % 2 === 0 ? '2026-12-04T20:00:00.000Z' : undefined,
          maximoNumber: i % 2 === 0 ? `MX-${100 + i}` : undefined,
          serviceRating: i % 2 === 0 ? 5 : undefined,
          hasClosurePhoto: i % 2 === 0,
        },
        history: [
          {
            id: `h_${i}`,
            timestamp: '2026-12-04T08:00:00.000Z',
            action: 'inspection',
            actorName: 'فاحص',
            actorRole: 'leader',
            status: 'broken',
            defects: ['plm_shower_leak'],
          },
        ],
      })
    );
  }

  // Add an out-of-window evaluation from 6 months ago (must NOT appear in 2026-12-01..2026-12-07 window)
  evaluations.push(
    makeEval(1, 99, {
      id: 'B01-W2-F2-BTH-TOI-99',
      fixtureTypeCode: 'TOI',
      updatedAt: '2026-05-01T10:00:00.000Z',
      history: [],
    })
  );

  const config = createDefaultReportConfig();
  config.periodPreset = 'custom';
  config.customStartDate = '2026-12-01';
  config.customEndDate = '2026-12-07';
  config.statuses = [];
  config.photoMode = 'all_before_after';
  config.sections.photographicEvidence = true;
  config.sections.fullDetailsTable = true;

  const report = buildComprehensiveReport({
    buildings,
    evaluations,
    config,
    nowDate: new Date('2026-12-07T10:00:00.000Z'),
  });

  // Zero truncation checks
  assert.equal(report.buildingRows.length, 16);
  assert.equal(report.detailItems.length, 20);
  assert.equal(report.photoEvidenceItems.length, 20);
  assert.equal(report.kpis.periodInspectionsCount, 20);
  assert.equal(report.kpis.periodMaintenanceClosedCount, 10);
  assert.equal(report.kpis.periodLeaderVerifiedCount, 10);
  assert.equal(report.slaSummary.avgTimeToMaximoHours, 2);
  assert.equal(report.slaSummary.avgTimeToClosureHours, 6);
  assert.equal(report.slaSummary.avgServiceRating, 5);
});

test('Report exports protect against CSV formula injection, XSS HTML injection, and SVG data URLs', () => {
  const b = makeBuilding(14);
  const ev = makeEval(14, 1, {
    notes: '<script>alert(1)</script>',
    inspectorName: '=HYPERLINK("http://evil.test","click")',
    photoBase64: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
    maintenanceTicket: {
      status: 'verified_closed',
      closurePhotoBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
      hasClosurePhoto: true,
    },
  });

  const config = createDefaultReportConfig('B14');
  config.periodPreset = 'all';
  config.statuses = [];
  config.photoMode = 'all_before_after';
  config.sections.photographicEvidence = true;
  config.sections.fullDetailsTable = true;
  config.sections.fieldNotesLog = true;
  const report = buildComprehensiveReport({ buildings: [b], evaluations: [ev], config });

  const csv = buildReportCsv(report);
  assert.ok(csv.includes('"\'=HYPERLINK(""http://evil.test"",""click"")"'));

  const vault: FacilityMediaVaultDoc = {
    id: `MEDIA_${ev.id}`,
    fixtureId: ev.id,
    buildingId: 'MEDIA_VAULT',
    photoBase64: ev.photoBase64,
    closurePhotoBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
    updatedAt: ev.updatedAt,
  };

  const photos = extractVaultPhotosForReport(
    report.detailItems[0],
    vault,
    'all_before_after'
  );
  // Malicious SVG dropped, valid JPEG preserved
  assert.equal(photos.length, 1);
  assert.ok(photos[0].url.startsWith('data:image/jpeg;base64,'));

  const html = buildStandaloneHtmlReport(report, config, { [ev.id]: vault });
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ=='));
});

test('hideInspectorNames strips personal names across detail rows and leader KPI rows', () => {
  const b = makeBuilding(5);
  const ev = makeEval(5, 1, { inspectorName: 'خالد السبيعي' });
  const config = createDefaultReportConfig('B05');
  config.periodPreset = 'all';
  config.hideInspectorNames = true;

  const report = buildComprehensiveReport({ buildings: [b], evaluations: [ev], config });
  assert.equal(report.detailItems[0].inspectorName, undefined);
  assert.equal(report.leaderRows[0].leaderName, 'B05');
});

test('Report engine and health scoring treat all trades symmetrically with zero bias toward any single defect', () => {
  const b1 = makeBuilding(1);
  const b2 = makeBuilding(2);
  const electricalEv = makeEval(1, 1, {
    categoryCode: 'COR',
    fixtureTypeCode: 'ELV',
    defects: ['hvac_elv_stopped'],
    status: 'broken',
    notes: 'توقف المصعد',
  });
  const leakEv = makeEval(2, 1, {
    categoryCode: 'BTH',
    fixtureTypeCode: 'SHW',
    defects: ['plm_shower_leak'],
    status: 'broken',
    notes: 'خلل بالدش',
  });

  const config = createDefaultReportConfig();
  config.periodPreset = 'all';
  const report = buildComprehensiveReport({
    buildings: [b1, b2],
    evaluations: [electricalEv, leakEv],
    config,
  });

  // Equal health score for equal broken status regardless of defect category
  assert.equal(report.buildingRows[0].healthScore, report.buildingRows[1].healthScore);

  // Neutral HTML/CSV outputs contain NO dedicated leak column or hardcoded single-defect spotlight
  const reportNoLeak = buildComprehensiveReport({
    buildings: [b1],
    evaluations: [electricalEv],
    config,
  });
  const html = buildStandaloneHtmlReport(reportNoLeak, config, {});
  const csv = buildReportCsv(reportNoLeak);
  assert.equal(html.includes('تسريب'), false);
  assert.equal(csv.includes('تسريب'), false);
});

test('Default report config is lightweight and never enables heavy tables/photos by default', () => {
  const def = createDefaultReportConfig();
  assert.equal(def.presetId, 'executive');
  assert.equal(def.photoMode, 'none');
  assert.equal(def.sections.fullDetailsTable, false);
  assert.equal(def.sections.photographicEvidence, false);
  assert.equal(def.sections.fieldNotesLog, false);
  assert.deepEqual(def.statuses, ['broken', 'needs_maintenance']);
});

test('canRoleOpenOfficialReports always permits admin and enforces role whitelist for others', () => {
  // Even when disabled globally, admin retains full access
  const disabledFlags = {
    enableOfficialReports: false,
    officialReportAllowedRoles: ['building_leader' as const, 'viewer' as const],
  };
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'admin'), true);
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'building_leader'), false);
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'viewer'), false);
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'maintenance'), false);
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'cleaning'), false);
  assert.equal(canRoleOpenOfficialReports(disabledFlags, 'public'), false);

  // When enabled with custom role whitelist (e.g. maintenance + viewer only)
  const scopedFlags = {
    enableOfficialReports: true,
    officialReportAllowedRoles: ['maintenance' as const, 'viewer' as const],
  };
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'admin'), true);
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'maintenance'), true);
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'viewer'), true);
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'building_leader'), false);
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'cleaning'), false);
  assert.equal(canRoleOpenOfficialReports(scopedFlags, 'public'), false);
});

test('Institutional A4 report has Cover Page, TOC, page breaks per section, SVG charts, and ZERO informal jargon', () => {
  const b1 = makeBuilding(1);
  const b2 = makeBuilding(2);
  const ev1 = makeEval(1, 1, {
    categoryCode: 'COR',
    fixtureTypeCode: 'ELV',
    defects: ['hvac_elv_stopped'],
    status: 'broken',
    notes: 'توقف المصعد الشرقي',
  });
  const ev2 = makeEval(2, 1, {
    categoryCode: 'BTH',
    fixtureTypeCode: 'WHT',
    defects: ['elc_heater_fault'],
    status: 'needs_maintenance',
  });

  const config = createDefaultReportConfig();
  config.periodPreset = 'all';
  config.statuses = [];
  config.photoMode = 'all_before_after';
  config.sections = {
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
  };

  const report = buildComprehensiveReport({
    buildings: [b1, b2],
    evaluations: [ev1, ev2],
    config,
  });

  const html = buildInstitutionalReportDocument(report, config, {});
  // Cover page + Table of Contents
  assert.ok(html.includes('class="cover-page"'));
  assert.ok(html.includes('class="toc-box"'));
  assert.ok(html.includes('page-break-after: always'));
  // Explicit page breaks between major sections
  assert.ok(html.includes('class="report-section page-break"'));
  assert.ok(html.includes('page-break-before: always'));
  // Vector SVG charts included, with ZERO SVG <text> nodes so RTL labels never overflow page margins
  assert.ok(html.includes('<svg '));
  assert.equal(html.includes('<text '), false);
  assert.ok(html.includes('class="dept-chart-table"'));
  assert.ok(html.includes('table-layout: fixed'));
  // Formal Approval / Signoff table included
  assert.ok(html.includes('class="signoff-grid"'));
  // ZERO informal/developer jargon or wrong institutional claims inside the official document
  assert.ok(html.includes('لجنة الابتكار والتطوير التقني'));
  assert.ok(html.includes('منصة متابعة وتقييم مرافق الإسكان الطلابي'));
  for (const forbidden of [
    'بدون اختصار',
    'بدون اقتطاع',
    'غير مقتطع',
    'عينة',
    'SLA',
    'عمادة شؤون الطلاب',
    'مدير إدارة الإسكان الطلابي',
    'إدارة الإسكان الطلابي',
    'مبادرة طلابية',
    'بجهود طلابية',
    'تقرير ميداني تقني مرفوع',
    'تقرير تحليلي مُعدّ',
    'التوقيع والختم الرسمي',
  ]) {
    assert.equal(
      html.includes(forbidden),
      false,
      `Found unprofessional/unauthorized attribution text '${forbidden}' inside official report document`
    );
  }
  // Word export includes MSO namespaces
  const wordHtml = buildInstitutionalReportDocument(report, config, {}, { forWordExport: true });
  assert.ok(wordHtml.includes('xmlns:w="urn:schemas-microsoft-com:office:word"'));

  // Proper Arabic grammar formatting
  assert.equal(formatArabicDays(0), 'أقل من يوم');
  assert.equal(formatArabicDays(1), 'يوم واحد');
  assert.equal(formatArabicDays(2), 'يومان');
  assert.equal(formatArabicDays(5), '5 أيام');
  assert.equal(formatArabicDays(14), '14 يوماً');
  assert.equal(formatArabicHours(1), 'ساعة واحدة');
  assert.equal(formatArabicHours(2), 'ساعتان');
  assert.equal(formatArabicHours(6), '6 ساعات');
  assert.equal(formatArabicHours(15), '15 ساعة');

  // OfficialReportModal MUST NOT call main-window window.print() (must use isolated iframe print engine)
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/Reports/OfficialReportModal.tsx'),
    'utf8'
  );
  assert.equal(modalSrc.includes('window.print()'), false);
  assert.ok(modalSrc.includes('printIsolatedReportDocument'));
});
