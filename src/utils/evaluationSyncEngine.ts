// ============================================================================
// Pure Synchronization, Conflict Resolution & Quota-Safe Cache Engine
// Zero browser/Firebase/Vite-env runtime dependencies (Node & Browser compatible)
// ============================================================================

import type {
  FacilityHistoryEvent,
  FixtureEvaluation,
  MaintenanceTicketInfo,
  MaintenanceTicketStatus,
} from '../types/hostel.ts';

export const TICKET_STATUS_PRIORITY: Record<MaintenanceTicketStatus, number> = {
  open: 1,
  in_progress: 2,
  pending_evaluation: 3,
  reopened: 4,
  verified_closed: 5,
};

function getTicketPriority(ev: FixtureEvaluation | undefined): number {
  const st = ev?.maintenanceTicket?.status;
  if (!st) return 0;
  return TICKET_STATUS_PRIORITY[st] || 0;
}

function parseTimestampMs(ts?: string): number {
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mergeHistoryLists(
  winner: FixtureEvaluation,
  loser: FixtureEvaluation
): FixtureEvaluation {
  const wHist = Array.isArray(winner.history) ? winner.history : [];
  const lHist = Array.isArray(loser.history) ? loser.history : [];
  if (lHist.length === 0) return winner;

  const byId = new Map<string, FacilityHistoryEvent>();
  for (const h of wHist) {
    if (h && h.id) byId.set(h.id, h);
  }
  let addedAny = false;
  for (const h of lHist) {
    if (h && h.id && !byId.has(h.id)) {
      byId.set(h.id, h);
      addedAny = true;
    }
  }
  if (!addedAny) return winner;

  const mergedHist = Array.from(byId.values())
    .sort((a, b) => parseTimestampMs(b.timestamp) - parseTimestampMs(a.timestamp))
    .slice(0, 25);

  return {
    ...winner,
    history: mergedHist,
  };
}

/**
 * Monotonic timestamp-aware conflict resolver:
 * Never allows a stale index or delayed snapshot to overwrite a newer local/remote evaluation.
 * If timestamps match exactly, prefers higher workflow progression (`verified_closed` > `reopened` >
 * `pending_evaluation` > `in_progress` > `open`), then `operational` status, then longer history.
 * Always preserves unique history entries from both records.
 */
export function pickNewerEvaluation(
  existing: FixtureEvaluation | undefined,
  incoming: FixtureEvaluation
): FixtureEvaluation {
  if (!existing) return incoming;

  const existingTs = parseTimestampMs(existing.updatedAt);
  const incomingTs = parseTimestampMs(incoming.updatedAt);

  let winner: FixtureEvaluation;
  let loser: FixtureEvaluation;

  if (existingTs > incomingTs) {
    winner = existing;
    loser = incoming;
  } else if (incomingTs > existingTs) {
    winner = incoming;
    loser = existing;
  } else {
    // Same timestamp tie-breaking
    const existingPrio = getTicketPriority(existing);
    const incomingPrio = getTicketPriority(incoming);

    if (existingPrio !== incomingPrio) {
      winner = existingPrio > incomingPrio ? existing : incoming;
      loser = winner === existing ? incoming : existing;
    } else if (existing.status !== incoming.status) {
      winner = existing.status === 'operational' ? existing : incoming;
      loser = winner === existing ? incoming : existing;
    } else {
      const existingHistLen = existing.history?.length || 0;
      const incomingHistLen = incoming.history?.length || 0;
      if (existingHistLen > incomingHistLen) {
        winner = existing;
        loser = incoming;
      } else {
        winner = incoming;
        loser = existing;
      }
    }
  }

  return mergeHistoryLists(winner, loser);
}

/**
 * Merges `overlayList` monotonically onto `baseList`, keeping whichever record
 * is newer for every evaluation ID, and excluding deleted records.
 */
export function mergeEvaluationsMonotonically(
  baseList: FixtureEvaluation[],
  overlayList: FixtureEvaluation[],
  deletedIds: string[] = []
): FixtureEvaluation[] {
  const deletedSet = new Set<string>(deletedIds.filter(Boolean));
  const merged = new Map<string, FixtureEvaluation>();

  for (const item of baseList) {
    if (!item || !item.id || !item.buildingId) continue;
    if (item.isDeleted || deletedSet.has(item.id)) {
      deletedSet.add(item.id);
      merged.delete(item.id);
      continue;
    }
    merged.set(item.id, pickNewerEvaluation(merged.get(item.id), item));
  }

  for (const item of overlayList) {
    if (!item || !item.id || !item.buildingId) continue;
    if (item.isDeleted || deletedSet.has(item.id)) {
      deletedSet.add(item.id);
      merged.delete(item.id);
      continue;
    }
    merged.set(item.id, pickNewerEvaluation(merged.get(item.id), item));
  }

  return Array.from(merged.values());
}

/**
 * Surgically patches ONLY the pack keys belonging to the updated building(s) inside a Schema V3 shard,
 * leaving every other building's JSON pack string byte-for-byte untouched.
 * Monotonically merges each evaluation so a stale client can never downgrade a newer cloud record.
 */
export function patchSingleBuildingInIndexShard(
  shardData: Record<string, any>,
  updatesForBuilding: FixtureEvaluation[],
  compactFn: (ev: FixtureEvaluation) => FixtureEvaluation = (ev) => ev
): {
  updated: boolean;
  shard: Record<string, any>;
  unresolvedIds: string[];
} {
  const existingPacks: Record<string, any> =
    shardData && typeof shardData.buildingPacks === 'object' && shardData.buildingPacks
      ? { ...shardData.buildingPacks }
      : {};

  const updatesByBuilding = new Map<string, FixtureEvaluation[]>();
  for (const ev of updatesForBuilding) {
    if (!ev || !ev.id || !ev.buildingId || ev.isDeleted) continue;
    const bId = ev.buildingId.toUpperCase();
    const list = updatesByBuilding.get(bId) || [];
    list.push(ev);
    updatesByBuilding.set(bId, list);
  }

  let updated = false;
  const unresolvedIds: string[] = [];
  const CHUNK_SIZE = 100;

  for (const [bId, buildingUpdates] of updatesByBuilding.entries()) {
    const packKeys = Object.keys(existingPacks)
      .filter((key) => key === bId || key.startsWith(`${bId}__`))
      .sort((a, b) => {
        const na = a.includes('__') ? Number(a.split('__')[1]) || 0 : 0;
        const nb = b.includes('__') ? Number(b.split('__')[1]) || 0 : 0;
        return na - nb;
      });

    if (packKeys.length === 0) {
      for (const u of buildingUpdates) {
        unresolvedIds.push(u.id);
      }
      continue;
    }

    // Parse only this building's packs; all other buildings remain untouched strings
    const parsedPacks = new Map<string, Record<string, FixtureEvaluation>>();
    const dirtyPackKeys = new Set<string>();

    for (const pk of packKeys) {
      const rawVal = existingPacks[pk];
      if (typeof rawVal === 'string' && rawVal.trim().startsWith('{')) {
        try {
          parsedPacks.set(pk, JSON.parse(rawVal));
        } catch {
          parsedPacks.set(pk, {});
        }
      } else if (rawVal && typeof rawVal === 'object') {
        parsedPacks.set(pk, { ...(rawVal as Record<string, FixtureEvaluation>) });
      } else {
        parsedPacks.set(pk, {});
      }
    }

    for (const rawUpdate of buildingUpdates) {
      const compactUpdate = compactFn(rawUpdate);
      let foundInKey: string | null = null;

      for (const pk of packKeys) {
        const packMap = parsedPacks.get(pk)!;
        if (Object.prototype.hasOwnProperty.call(packMap, compactUpdate.id)) {
          foundInKey = pk;
          break;
        }
      }

      if (foundInKey) {
        const packMap = parsedPacks.get(foundInKey)!;
        const prevEntry = packMap[compactUpdate.id];
        const winner = pickNewerEvaluation(prevEntry, compactUpdate);
        if (JSON.stringify(prevEntry) !== JSON.stringify(winner)) {
          packMap[compactUpdate.id] = winner;
          dirtyPackKeys.add(foundInKey);
        }
      } else {
        // New evaluation for a building already present in this shard
        const lastKey = packKeys[packKeys.length - 1];
        const lastPack = parsedPacks.get(lastKey)!;
        const lastCount = Object.keys(lastPack).length;

        if (lastCount < CHUNK_SIZE) {
          lastPack[compactUpdate.id] = compactUpdate;
          dirtyPackKeys.add(lastKey);
        } else if (lastKey.includes('__')) {
          const nextNum = (Number(lastKey.split('__')[1]) || packKeys.length) + 1;
          const nextKey = `${bId}__${nextNum}`;
          parsedPacks.set(nextKey, { [compactUpdate.id]: compactUpdate });
          packKeys.push(nextKey);
          dirtyPackKeys.add(nextKey);
        } else {
          // Single unchunked pack reached CHUNK_SIZE -> add chunk 2 without moving existing items
          const nextKey = `${bId}__2`;
          parsedPacks.set(nextKey, { [compactUpdate.id]: compactUpdate });
          packKeys.push(nextKey);
          dirtyPackKeys.add(nextKey);
        }
      }
    }

    if (dirtyPackKeys.size > 0) {
      updated = true;
      for (const pk of dirtyPackKeys) {
        existingPacks[pk] = JSON.stringify(parsedPacks.get(pk)!);
      }
    }
  }

  return {
    updated,
    shard: {
      ...shardData,
      buildingPacks: existingPacks,
    },
    unresolvedIds,
  };
}

/**
 * Compares live ticket documents against index evaluations and identifies all drifted tickets
 * and affected buildings (missing in index, stale index timestamp, or regressed ticket/fixture status).
 */
export function detectDriftedIndexBuildings(
  indexEvaluations: FixtureEvaluation[],
  liveTickets: FixtureEvaluation[]
): {
  driftedTickets: FixtureEvaluation[];
  driftedBuildingIds: string[];
} {
  const indexMap = new Map<string, FixtureEvaluation>();
  for (const item of indexEvaluations) {
    if (item && item.id && !item.isDeleted) {
      indexMap.set(item.id, item);
    }
  }

  const driftedTickets: FixtureEvaluation[] = [];
  const buildingSet = new Set<string>();

  for (const live of liveTickets) {
    if (!live || !live.id || !live.buildingId || live.isDeleted) continue;
    const idx = indexMap.get(live.id);
    if (!idx) {
      driftedTickets.push(live);
      buildingSet.add(live.buildingId.toUpperCase());
      continue;
    }

    const liveTs = parseTimestampMs(live.updatedAt);
    const idxTs = parseTimestampMs(idx.updatedAt);
    const statusDiff =
      live.maintenanceTicket?.status !== idx.maintenanceTicket?.status ||
      live.status !== idx.status;

    if (
      liveTs > idxTs + 1000 ||
      (statusDiff && pickNewerEvaluation(idx, live) === live)
    ) {
      driftedTickets.push(live);
      buildingSet.add(live.buildingId.toUpperCase());
    }
  }

  return {
    driftedTickets,
    driftedBuildingIds: Array.from(buildingSet).sort(),
  };
}

/**
 * Prevents non-closing mutations (chat messages, Maximo updates, starting work) initiated from a
 * stale client snapshot from regressing a ticket that has already progressed (e.g. `verified_closed`
 * or `pending_evaluation`).
 */
export function preventTicketStatusRegression(
  latestLive: FixtureEvaluation | undefined,
  incoming: FixtureEvaluation,
  action: 'chat_message' | 'maximo_registered' | 'start_work',
  actorInfo?: {
    actorName?: string;
    actorRole?: 'leader' | 'maintenance' | 'cleaning' | 'admin';
    maximoNumber?: string;
    maximoUrl?: string;
    attachmentBase64?: string;
    attachmentName?: string;
    attachmentType?: 'pdf' | 'image';
    nowIso?: string;
  }
): FixtureEvaluation {
  const base = latestLive ? pickNewerEvaluation(incoming, latestLive) : incoming;
  const nowIso = actorInfo?.nowIso || new Date().toISOString();
  const baseTicket = base.maintenanceTicket;

  if (action === 'chat_message') {
    const role = actorInfo?.actorRole;
    const shouldMoveOpenToInProgress =
      (role === 'maintenance' || role === 'cleaning') &&
      (!baseTicket || baseTicket.status === 'open');

    const preservedTicket: MaintenanceTicketInfo | undefined = shouldMoveOpenToInProgress
      ? {
          ...(baseTicket || { status: 'in_progress' }),
          status: 'in_progress',
          registeredAt: baseTicket?.registeredAt || nowIso,
          registeredBy: baseTicket?.registeredBy || actorInfo?.actorName,
        }
      : baseTicket;

    return {
      ...base,
      maintenanceTicket: preservedTicket,
    };
  }

  // action === 'maximo_registered' | 'start_work'
  const currentStatus = baseTicket?.status || 'open';
  const isAlreadyAdvanced =
    currentStatus === 'pending_evaluation' || currentStatus === 'verified_closed';

  if (action === 'start_work') {
    const preservedStatus: MaintenanceTicketStatus = isAlreadyAdvanced
      ? currentStatus
      : 'in_progress';
    return {
      ...base,
      maintenanceTicket: {
        ...(baseTicket || { status: preservedStatus }),
        status: preservedStatus,
        registeredAt: baseTicket?.registeredAt || nowIso,
        registeredBy: baseTicket?.registeredBy || actorInfo?.actorName,
      },
    };
  }

  // maximo_registered: keep verified_closed or pending_evaluation untouched while allowing metadata enrichment
  const nextStatus: MaintenanceTicketStatus =
    currentStatus === 'open' || currentStatus === 'reopened'
      ? 'in_progress'
      : currentStatus;

  return {
    ...base,
    maintenanceTicket: {
      ...(baseTicket || { status: nextStatus }),
      status: nextStatus,
      maximoNumber: actorInfo?.maximoNumber ?? baseTicket?.maximoNumber,
      maximoUrl: actorInfo?.maximoUrl !== undefined ? actorInfo.maximoUrl : baseTicket?.maximoUrl,
      maximoAttachmentBase64:
        actorInfo?.attachmentBase64 ?? baseTicket?.maximoAttachmentBase64,
      maximoAttachmentName: actorInfo?.attachmentName ?? baseTicket?.maximoAttachmentName,
      maximoAttachmentType: actorInfo?.attachmentType ?? baseTicket?.maximoAttachmentType,
      registeredAt: baseTicket?.registeredAt || nowIso,
      registeredBy: baseTicket?.registeredBy || actorInfo?.actorName,
    },
  };
}

function measureUtf8Bytes(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

/**
 * Builds a localStorage-safe subset of the evaluation cache bounded strictly below `maxBytes`
 * (default 3.2 MB), always retaining 100% of tickets (`maintenanceTicket != null` or
 * `status !== 'operational'`) first, then `priorityBuildingId`, then newest operational entries.
 */
export function buildQuotaSafeLocalCacheSnapshot(
  cacheMap: Record<string, FixtureEvaluation>,
  maxBytes: number = 3_200_000,
  priorityBuildingId?: string
): Record<string, FixtureEvaluation> {
  const entries = Object.entries(cacheMap).filter(
    ([, ev]) => ev && typeof ev === 'object' && ev.id && ev.buildingId && !ev.isDeleted
  );

  const fullObj: Record<string, FixtureEvaluation> = {};
  for (const [id, ev] of entries) {
    fullObj[id] = ev;
  }
  if (measureUtf8Bytes(JSON.stringify(fullObj)) <= maxBytes) {
    return fullObj;
  }

  const targetBuilding = priorityBuildingId ? priorityBuildingId.toUpperCase() : undefined;
  const tier1Tickets: Array<[string, FixtureEvaluation]> = [];
  const tier2PriorityBuilding: Array<[string, FixtureEvaluation]> = [];
  const tier3Remaining: Array<[string, FixtureEvaluation]> = [];

  for (const pair of entries) {
    const [, ev] = pair;
    if (ev.maintenanceTicket != null || ev.status !== 'operational') {
      tier1Tickets.push(pair);
    } else if (targetBuilding && ev.buildingId.toUpperCase() === targetBuilding) {
      tier2PriorityBuilding.push(pair);
    } else {
      tier3Remaining.push(pair);
    }
  }

  // Sort tier 3 newest first so stale operational items are evicted first
  tier3Remaining.sort(
    ([, a], [, b]) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt)
  );

  const snapshot: Record<string, FixtureEvaluation> = {};
  let runningBytes = 2; // '{}'

  const addIfFits = (id: string, ev: FixtureEvaluation, forceInclude: boolean): boolean => {
    const serializedEntry = `${JSON.stringify(id)}:${JSON.stringify(ev)},`;
    const entryBytes = measureUtf8Bytes(serializedEntry);
    if (!forceInclude && runningBytes + entryBytes > maxBytes) {
      return false;
    }
    snapshot[id] = ev;
    runningBytes += entryBytes;
    return true;
  };

  // Tier 1: ALL maintenance tickets & non-operational items are always retained
  for (const [id, ev] of tier1Tickets) {
    addIfFits(id, ev, true);
  }

  // Tier 2: Active building's operational records
  for (const [id, ev] of tier2PriorityBuilding) {
    if (!addIfFits(id, ev, false)) break;
  }

  // Tier 3: Other recent operational records until budget is reached
  for (const [id, ev] of tier3Remaining) {
    if (!addIfFits(id, ev, false)) break;
  }

  return snapshot;
}
