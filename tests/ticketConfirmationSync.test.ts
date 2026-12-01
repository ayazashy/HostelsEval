import test from 'node:test';
import assert from 'node:assert/strict';
import type { FixtureEvaluation } from '../src/types/hostel.ts';
import {
  pickNewerEvaluation,
  mergeEvaluationsMonotonically,
  patchSingleBuildingInIndexShard,
  detectDriftedIndexBuildings,
  preventTicketStatusRegression,
  buildQuotaSafeLocalCacheSnapshot,
} from '../src/utils/evaluationSyncEngine.ts';

function makeEval(overrides: Partial<FixtureEvaluation> = {}): FixtureEvaluation {
  return {
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    wingId: 1,
    floor: 1,
    categoryCode: 'BTH',
    fixtureTypeCode: 'SHW',
    fixtureNameAr: 'دش استحمام',
    fixtureIndex: 1,
    status: 'needs_maintenance',
    defects: ['leak'],
    rating: 3,
    hasPhoto: false,
    updatedAt: '2026-11-30T08:19:55.081Z',
    ...overrides,
  };
}

test('Test 1: B10 production drift scenario resolves confirmed live tickets over stale pending_evaluation index', () => {
  const staleIndexShw = makeEval({
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T08:19:55.081Z',
    maintenanceTicket: {
      status: 'pending_evaluation',
      closedAt: '2026-11-30T08:06:02.856Z',
      closedBy: 'تجارب رواد المباني',
    },
    history: [
      {
        id: 'h_chat',
        timestamp: '2026-11-30T08:19:55.081Z',
        action: 'chat_message',
        actorName: 'تجارب رواد المباني',
        actorRole: 'maintenance',
        status: 'needs_maintenance',
      },
    ],
  });

  const staleIndexToi = makeEval({
    id: 'B10-W1-F1-BTH-TOI-03',
    buildingId: 'B10',
    fixtureTypeCode: 'TOI',
    fixtureIndex: 3,
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T08:03:29.098Z',
    maintenanceTicket: {
      status: 'pending_evaluation',
      maximoNumber: '753954',
      closedAt: '2026-11-30T07:47:01.003Z',
    },
  });

  const liveConfirmedShw = makeEval({
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    status: 'operational',
    defects: [],
    rating: 5,
    updatedAt: '2026-11-30T08:20:49.761Z',
    maintenanceTicket: {
      status: 'verified_closed',
      closedAt: '2026-11-30T08:06:02.856Z',
      verifiedAt: '2026-11-30T08:20:49.760Z',
      verifiedBy: 'عبدالله راشد',
      ksuEvaluationConfirmed: true,
    },
    history: [
      {
        id: 'h_verified',
        timestamp: '2026-11-30T08:20:49.761Z',
        action: 'leader_verified',
        actorName: 'عبدالله راشد',
        actorRole: 'leader',
        status: 'operational',
      },
    ],
  });

  const liveConfirmedToi = makeEval({
    id: 'B10-W1-F1-BTH-TOI-03',
    buildingId: 'B10',
    fixtureTypeCode: 'TOI',
    fixtureIndex: 3,
    status: 'operational',
    defects: [],
    rating: 5,
    updatedAt: '2026-11-30T08:04:09.177Z',
    maintenanceTicket: {
      status: 'verified_closed',
      maximoNumber: '753954',
      verifiedAt: '2026-11-30T08:04:09.177Z',
      verifiedBy: 'عبدالله راشد',
    },
  });

  const merged = mergeEvaluationsMonotonically(
    [staleIndexShw, staleIndexToi],
    [liveConfirmedShw, liveConfirmedToi]
  );

  const resShw = merged.find((e) => e.id === 'B10-W1-F1-BTH-SHW-01')!;
  const resToi = merged.find((e) => e.id === 'B10-W1-F1-BTH-TOI-03')!;

  assert.equal(resShw.status, 'operational');
  assert.equal(resShw.maintenanceTicket?.status, 'verified_closed');
  assert.equal(resToi.status, 'operational');
  assert.equal(resToi.maintenanceTicket?.status, 'verified_closed');

  const drift = detectDriftedIndexBuildings(
    [staleIndexShw, staleIndexToi],
    [liveConfirmedShw, liveConfirmedToi]
  );
  assert.deepEqual(drift.driftedBuildingIds, ['B10']);
  assert.equal(drift.driftedTickets.length, 2);
});

test('Test 2: Cross-building isolation in patchSingleBuildingInIndexShard leaves B10 pack byte-for-byte untouched when updating B14', () => {
  const b10Confirmed = makeEval({
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    status: 'operational',
    updatedAt: '2026-11-30T08:20:49.761Z',
    maintenanceTicket: { status: 'verified_closed', verifiedBy: 'عبدالله راشد' },
  });
  const b14Open = makeEval({
    id: 'B14-W2-F3-BTH-SNK-01',
    buildingId: 'B14',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T07:00:00.000Z',
    maintenanceTicket: { status: 'open' },
  });

  const originalB10Json = JSON.stringify({ [b10Confirmed.id]: b10Confirmed });
  const originalShard = {
    id: 'GLOBAL_CAMPUS_LIGHT_INDEX_PART_3',
    schemaVersion: 3,
    buildingPacks: {
      B10: originalB10Json,
      B14__1: JSON.stringify({ [b14Open.id]: b14Open }),
    },
  };

  const b14Update = makeEval({
    id: 'B14-W2-F3-BTH-SNK-01',
    buildingId: 'B14',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T09:00:00.000Z',
    maintenanceTicket: { status: 'in_progress', maximoNumber: '881234' },
  });

  const patched = patchSingleBuildingInIndexShard(originalShard, [b14Update]);
  assert.equal(patched.updated, true);
  assert.deepEqual(patched.unresolvedIds, []);
  // B10 string must be 100% byte-for-byte identical
  assert.equal(patched.shard.buildingPacks.B10, originalB10Json);

  const updatedB14Map = JSON.parse(patched.shard.buildingPacks.B14__1);
  assert.equal(
    updatedB14Map['B14-W2-F3-BTH-SNK-01'].maintenanceTicket.status,
    'in_progress'
  );
  assert.equal(
    updatedB14Map['B14-W2-F3-BTH-SNK-01'].maintenanceTicket.maximoNumber,
    '881234'
  );
});

test('Test 3: Same-building concurrent stale write cannot downgrade verified_closed to pending_evaluation', () => {
  const cloudVerified = makeEval({
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    status: 'operational',
    defects: [],
    rating: 5,
    updatedAt: '2026-11-30T08:20:49.761Z',
    maintenanceTicket: { status: 'verified_closed', verifiedBy: 'عبدالله راشد' },
  });
  const shard = {
    id: 'GLOBAL_CAMPUS_LIGHT_INDEX_PART_3',
    buildingPacks: {
      B10: JSON.stringify({ [cloudVerified.id]: cloudVerified }),
    },
  };

  const staleIncoming = makeEval({
    id: 'B10-W1-F1-BTH-SHW-01',
    buildingId: 'B10',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T08:19:55.081Z',
    maintenanceTicket: { status: 'pending_evaluation' },
  });

  const res = patchSingleBuildingInIndexShard(shard, [staleIncoming]);
  assert.equal(res.updated, false);
  const stored = JSON.parse(res.shard.buildingPacks.B10)[cloudVerified.id];
  assert.equal(stored.status, 'operational');
  assert.equal(stored.maintenanceTicket.status, 'verified_closed');
});

test('Test 4: Multi-chunk building pack patching updates existing item in B01__3 in place with zero duplicates', () => {
  const buildingPacks: Record<string, string> = {};
  for (let chunk = 1; chunk <= 5; chunk++) {
    const map: Record<string, FixtureEvaluation> = {};
    for (let i = 1; i <= 10; i++) {
      const id = `B01-W1-F${chunk}-BTH-SNK-${String(i).padStart(2, '0')}`;
      map[id] = makeEval({
        id,
        buildingId: 'B01',
        floor: chunk,
        fixtureIndex: i,
        status: 'operational',
        updatedAt: '2026-11-28T10:00:00.000Z',
      });
    }
    buildingPacks[`B01__${chunk}`] = JSON.stringify(map);
  }

  const targetId = 'B01-W1-F3-BTH-SNK-05';
  const targetUpdate = makeEval({
    id: targetId,
    buildingId: 'B01',
    floor: 3,
    fixtureIndex: 5,
    status: 'operational',
    updatedAt: '2026-11-30T12:00:00.000Z',
    maintenanceTicket: { status: 'verified_closed', verifiedBy: 'قائد المبنى' },
  });

  const res = patchSingleBuildingInIndexShard({ buildingPacks }, [targetUpdate]);
  assert.equal(res.updated, true);

  let occurrences = 0;
  for (let chunk = 1; chunk <= 5; chunk++) {
    const parsed = JSON.parse(res.shard.buildingPacks[`B01__${chunk}`]);
    if (parsed[targetId]) {
      occurrences++;
      assert.equal(chunk, 3);
      assert.equal(parsed[targetId].maintenanceTicket.status, 'verified_closed');
    }
  }
  assert.equal(occurrences, 1);
});

test('Test 5: preventTicketStatusRegression blocks stale chat, maximo_registered, and start_work from reverting verified_closed or pending_evaluation', () => {
  const liveVerified = makeEval({
    id: 'B10-W1-F1-BTH-TOI-03',
    buildingId: 'B10',
    status: 'operational',
    defects: [],
    rating: 5,
    updatedAt: '2026-11-30T08:04:09.177Z',
    maintenanceTicket: {
      status: 'verified_closed',
      maximoNumber: '753954',
      verifiedAt: '2026-11-30T08:04:09.177Z',
      verifiedBy: 'عبدالله راشد',
    },
  });

  const staleTechSnapshot = makeEval({
    id: 'B10-W1-F1-BTH-TOI-03',
    buildingId: 'B10',
    status: 'needs_maintenance',
    defects: ['clogged'],
    updatedAt: '2026-11-30T07:47:01.003Z',
    maintenanceTicket: {
      status: 'pending_evaluation',
      maximoNumber: '753954',
    },
  });

  const afterChat = preventTicketStatusRegression(
    liveVerified,
    staleTechSnapshot,
    'chat_message',
    { actorName: 'فني الصيانة', actorRole: 'maintenance' }
  );
  assert.equal(afterChat.status, 'operational');
  assert.equal(afterChat.maintenanceTicket?.status, 'verified_closed');

  const afterMaximo = preventTicketStatusRegression(
    liveVerified,
    staleTechSnapshot,
    'maximo_registered',
    { actorName: 'فني الصيانة', maximoNumber: '753954', maximoUrl: 'https://maximo.example/753954' }
  );
  assert.equal(afterMaximo.status, 'operational');
  assert.equal(afterMaximo.maintenanceTicket?.status, 'verified_closed');
  assert.equal(afterMaximo.maintenanceTicket?.maximoUrl, 'https://maximo.example/753954');

  const afterStart = preventTicketStatusRegression(
    liveVerified,
    staleTechSnapshot,
    'start_work',
    { actorName: 'فني الصيانة', actorRole: 'maintenance' }
  );
  assert.equal(afterStart.status, 'operational');
  assert.equal(afterStart.maintenanceTicket?.status, 'verified_closed');

  const livePending = makeEval({
    id: 'B19-W1-F2-BTH-SNK-01',
    buildingId: 'B19',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T09:00:00.000Z',
    maintenanceTicket: { status: 'pending_evaluation' },
  });
  const staleOpen = makeEval({
    id: 'B19-W1-F2-BTH-SNK-01',
    buildingId: 'B19',
    status: 'needs_maintenance',
    updatedAt: '2026-11-30T08:00:00.000Z',
    maintenanceTicket: { status: 'open' },
  });
  const afterPendingStart = preventTicketStatusRegression(
    livePending,
    staleOpen,
    'start_work',
    { actorName: 'فني', actorRole: 'maintenance' }
  );
  assert.equal(afterPendingStart.maintenanceTicket?.status, 'pending_evaluation');
});

test('Test 6: Same-timestamp tie-breaking prefers higher workflow status and merges unique history', () => {
  const ts = '2026-11-30T10:00:00.000Z';
  const pendingSameTs = makeEval({
    id: 'B05-W1-F1-BTH-TOI-01',
    buildingId: 'B05',
    status: 'needs_maintenance',
    updatedAt: ts,
    maintenanceTicket: { status: 'pending_evaluation' },
    history: [
      {
        id: 'h_1',
        timestamp: '2026-11-30T09:00:00.000Z',
        action: 'inspection',
        actorName: 'القائد',
        actorRole: 'leader',
        status: 'needs_maintenance',
      },
    ],
  });

  const verifiedSameTs = makeEval({
    id: 'B05-W1-F1-BTH-TOI-01',
    buildingId: 'B05',
    status: 'operational',
    updatedAt: ts,
    maintenanceTicket: { status: 'verified_closed', verifiedBy: 'القائد' },
    history: [
      {
        id: 'h_2',
        timestamp: '2026-11-30T10:00:00.000Z',
        action: 'leader_verified',
        actorName: 'القائد',
        actorRole: 'leader',
        status: 'operational',
      },
    ],
  });

  const winner1 = pickNewerEvaluation(pendingSameTs, verifiedSameTs);
  const winner2 = pickNewerEvaluation(verifiedSameTs, pendingSameTs);
  assert.equal(winner1.maintenanceTicket?.status, 'verified_closed');
  assert.equal(winner2.maintenanceTicket?.status, 'verified_closed');
  assert.equal(winner1.history?.length, 2);
  assert.equal(winner2.history?.length, 2);
});

test('Test 7: Quota-safe localStorage snapshot stays below 3.2 MB while retaining 100% of all maintenance tickets', () => {
  const largeCache: Record<string, FixtureEvaluation> = {};
  const fillerNote = 'سجل فحص تشغيلي دوري '.repeat(20); // Inflate each item to ~1 KB so 7,000 items > 6 MB

  for (let i = 0; i < 450; i++) {
    const id = `B10-W1-F1-BTH-TKT-${String(i).padStart(4, '0')}`;
    largeCache[id] = makeEval({
      id,
      buildingId: `B${String((i % 34) + 1).padStart(2, '0')}`,
      status: i % 2 === 0 ? 'needs_maintenance' : 'operational',
      notes: fillerNote,
      maintenanceTicket: {
        status: i % 3 === 0 ? 'verified_closed' : 'pending_evaluation',
        maximoNumber: `75${i}`,
      },
    });
  }

  for (let i = 0; i < 6550; i++) {
    const id = `B27-W2-F2-BTH-OK-${String(i).padStart(4, '0')}`;
    largeCache[id] = makeEval({
      id,
      buildingId: `B${String((i % 34) + 1).padStart(2, '0')}`,
      status: 'operational',
      defects: [],
      notes: fillerNote,
      updatedAt: `2026-11-${String((i % 28) + 1).padStart(2, '0')}T10:00:00.000Z`,
    });
  }

  const rawBytes = new TextEncoder().encode(JSON.stringify(largeCache)).length;
  assert.ok(rawBytes > 6_000_000, `Expected >6 MB raw cache, got ${rawBytes}`);

  const maxBytes = 3_200_000;
  const safeSnapshot = buildQuotaSafeLocalCacheSnapshot(largeCache, maxBytes, 'B10');
  const safeBytes = new TextEncoder().encode(JSON.stringify(safeSnapshot)).length;

  assert.ok(safeBytes <= maxBytes, `Expected <= ${maxBytes} bytes, got ${safeBytes}`);

  // Verify 100% of the 450 ticket records survived eviction
  let retainedTickets = 0;
  for (let i = 0; i < 450; i++) {
    const id = `B10-W1-F1-BTH-TKT-${String(i).padStart(4, '0')}`;
    if (safeSnapshot[id]) retainedTickets++;
  }
  assert.equal(retainedTickets, 450);
});
