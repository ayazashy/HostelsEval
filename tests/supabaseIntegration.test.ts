import test from 'node:test';
import assert from 'node:assert/strict';
import type { FacilityMediaVaultDoc, FixtureEvaluation } from '../src/types/hostel.ts';
import {
  evaluationToRow,
  mediaRowsToVault,
  rowToEvaluation,
  vaultToMediaRows,
} from '../src/utils/supabaseMappers.ts';

const SUPABASE_URL = 'https://lukqxgizskuavcbbcmib.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

test('evaluationToRow <-> rowToEvaluation round-trips cleanly and omits generated ticket_status', () => {
  const sampleEval: FixtureEvaluation = {
    id: 'B10-W1-F2-BTH-SHW-01',
    buildingId: 'B10',
    wingId: 1,
    floor: 2,
    categoryCode: 'BTH',
    fixtureTypeCode: 'SHW',
    fixtureNameAr: 'مروش',
    fixtureNameEn: 'Shower',
    fixtureIndex: 1,
    status: 'needs_maintenance',
    defects: ['leak', 'broken_mixer'],
    notes: 'تسريب مياه في الخلاط العلوي',
    rating: 2,
    hasPhoto: true,
    mediaCount: 2,
    mediaMeta: [
      { id: 'img_1', type: 'image', capturedAt: '2026-12-06T10:00:00.000Z', capturedBy: 'رائد المبنى 10' },
      { id: 'img_2', type: 'image', capturedAt: '2026-12-06T10:01:00.000Z', capturedBy: 'رائد المبنى 10' },
    ],
    history: [
      {
        id: 'evt_1',
        timestamp: '2026-12-06T10:00:00.000Z',
        action: 'evaluated',
        actorName: 'رائد المبنى 10',
        actorRole: 'building_leader',
        status: 'needs_maintenance',
        defects: ['leak', 'broken_mixer'],
        notes: 'بلاغ أولي',
      },
      {
        id: 'evt_2',
        timestamp: '2026-12-06T11:30:00.000Z',
        action: 'closed_by_maintenance',
        actorName: 'فني الصيانة',
        actorRole: 'maintenance',
        status: 'needs_maintenance',
        notes: 'تم استبدال القلب والاختبار',
      },
    ],
    maintenanceTicket: {
      status: 'pending_evaluation',
      maximoTicketNumber: 'MX-88241',
      closedAt: '2026-12-06T11:30:00.000Z',
      closedBy: 'فني الصيانة',
    },
    inspectorName: 'رائد المبنى 10',
    inspectorId: 'leader_B10',
    updatedAt: '2026-12-06T11:30:00.000Z',
  };

  const row = evaluationToRow(sampleEval);
  assert.equal('ticket_status' in row, false, 'ticket_status must never be sent on writes (generated column)');
  assert.equal(row.id, sampleEval.id);
  assert.equal(row.building_id, 'B10');
  assert.equal(row.has_photo, true);
  assert.equal(row.media_count, 2);

  // Simulate Postgres returning row with stored generated ticket_status
  const roundTripped = rowToEvaluation({
    ...row,
    ticket_status: 'pending_evaluation',
  });

  assert.equal(roundTripped.id, sampleEval.id);
  assert.equal(roundTripped.buildingId, sampleEval.buildingId);
  assert.equal(roundTripped.wingId, sampleEval.wingId);
  assert.equal(roundTripped.floor, sampleEval.floor);
  assert.deepEqual(roundTripped.defects, sampleEval.defects);
  assert.deepEqual(roundTripped.mediaMeta, sampleEval.mediaMeta);
  assert.deepEqual(roundTripped.history, sampleEval.history);
  assert.deepEqual(roundTripped.maintenanceTicket, sampleEval.maintenanceTicket);
  assert.equal(roundTripped.notes, sampleEval.notes);
  assert.equal(roundTripped.inspectorName, sampleEval.inspectorName);
  assert.equal(roundTripped.inspectorId, sampleEval.inspectorId);
});

test('vaultToMediaRows <-> mediaRowsToVault round-trips all media slot types', () => {
  const fixtureId = 'B05-W1-F1-BTH-WHT-02';
  const vault: FacilityMediaVaultDoc = {
    fixtureId,
    photoBase64: 'data:image/jpeg;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAprimary',
    media: [
      {
        id: 'm1',
        type: 'image',
        url: 'data:image/jpeg;base64,BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBmediaOne',
        name: 'front.jpg',
        capturedAt: '2026-12-06T09:00:00.000Z',
        capturedBy: 'المشرف',
      },
      {
        id: 'm2',
        type: 'image',
        url: 'data:image/jpeg;base64,CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCmediaTwo',
        name: 'side.jpg',
        capturedAt: '2026-12-06T09:01:00.000Z',
        capturedBy: 'المشرف',
      },
    ],
    closurePhotoBase64: 'data:image/jpeg;base64,DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDclosure',
    maximoAttachmentBase64: 'data:application/pdf;base64,JVBERi0xLjQKJcOkw7zDtsOfCjIgMCBvYmoKPDwvTGVuZ3Ro',
    maximoAttachmentName: 'work_order_88241.pdf',
    maximoAttachmentType: 'pdf',
    lastRejectionPhotoBase64: 'data:image/jpeg;base64,EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEreject',
    historyMediaById: {
      evt_1: [
        {
          id: 'hm_1',
          type: 'image',
          url: 'data:image/jpeg;base64,FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFhistImg',
          name: 'evt_1.jpg',
          capturedAt: '2026-12-06T09:05:00.000Z',
          capturedBy: 'رائد المبنى 05',
        },
      ],
    },
    updatedAt: '2026-12-06T12:00:00.000Z',
  };

  const rows = vaultToMediaRows(fixtureId, vault);
  assert.equal(rows.length, 7);

  const slotKeys = rows.map((r) => r.slot_key).sort();
  assert.deepEqual(slotKeys, [
    'closure',
    'history:evt_1:hm_1',
    'maximo',
    'media:m1',
    'media:m2',
    'primary',
    'rejection',
  ]);

  const reconstructed = mediaRowsToVault(fixtureId, rows);
  assert.ok(reconstructed);
  assert.equal(reconstructed.fixtureId, fixtureId);
  assert.equal(reconstructed.photoBase64, vault.photoBase64);
  assert.equal(reconstructed.closurePhotoBase64, vault.closurePhotoBase64);
  assert.equal(reconstructed.maximoAttachmentBase64, vault.maximoAttachmentBase64);
  assert.equal(reconstructed.maximoAttachmentName, 'work_order_88241.pdf');
  assert.equal(reconstructed.maximoAttachmentType, 'pdf');
  assert.equal(reconstructed.lastRejectionPhotoBase64, vault.lastRejectionPhotoBase64);
  assert.equal(reconstructed.media?.length, 2);
  assert.equal(reconstructed.media?.[0]?.id, 'm1');
  assert.equal(reconstructed.media?.[1]?.id, 'm2');
  assert.equal(reconstructed.historyMediaById?.evt_1?.length, 1);
  assert.equal(
    reconstructed.historyMediaById?.evt_1?.[0]?.url,
    vault.historyMediaById?.evt_1?.[0]?.url
  );
});

test('Live Supabase RLS blocks unauthenticated POST and exposes only safe system_config keys publicly', async () => {
  const probePayload = {
    key: 'site_maintenance',
    value: {
      enabled: false,
      allowedRoles: ['admin', 'public'],
    },
    updated_at: new Date().toISOString(),
  };

  // 1. Unauthenticated POST MUST fail with 401/403
  const unauthRes = await fetch(`${SUPABASE_URL}/rest/v1/system_config`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify(probePayload),
  });
  assert.ok(
    unauthRes.status === 401 || unauthRes.status === 403,
    `Expected 401/403 without admin JWT, got HTTP ${unauthRes.status}`
  );

  // 2. Public GET on site_maintenance succeeds (200)
  const readPublicRes = await fetch(
    `${SUPABASE_URL}/rest/v1/system_config?key=eq.site_maintenance&select=key,value,updated_at`,
    {
      method: 'GET',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
    }
  );
  assert.equal(readPublicRes.status, 200);
  const rows = (await readPublicRes.json()) as Array<{ key: string }>;
  assert.ok(Array.isArray(rows));

  // 3. Public GET on non-public system_config key returns empty []
  const readPrivateCfg = await fetch(
    `${SUPABASE_URL}/rest/v1/system_config?key=eq.connection_probe&select=key,value`,
    {
      method: 'GET',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
      },
    }
  );
  assert.equal(readPrivateCfg.status, 200);
  const privRows = (await readPrivateCfg.json()) as Array<{ key: string }>;
  assert.equal(privRows.length, 0);
});
