#!/usr/bin/env node
// ============================================================================
// Zero-Data-Loss Streaming Firestore -> Supabase Migration, Import & Parity Audit
// Commands:
//   npm run migrate:firestore
//   node scripts/migrateFirestoreToSupabase.mjs --reset-checkpoint
//   npm run verify:migration
//   node scripts/migrateFirestoreToSupabase.mjs --from-json ./backup.json
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { evaluationToRow, vaultToMediaRows } from '../src/utils/supabaseMappers.ts';
import { pickNewerEvaluation } from '../src/utils/evaluationSyncEngine.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CHECKPOINT_PATH = path.join(ROOT_DIR, '.migration-checkpoint.json');
const MAX_FIRESTORE_READS = Number(process.env.MAX_FIRESTORE_READS || 45000);
const SAFE_MEDIA_MIME_RE =
  /^data:(image\/(jpeg|jpg|png|webp|gif)|application\/pdf|video\/(mp4|webm));base64,[A-Za-z0-9+/=]+$/i;
let firestoreReadsCounter = 0;

const FIREBASE_PROJECT_ID =
  process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'hostelseval';
const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL || 'https://lukqxgizskuavcbbcmib.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

async function createAuthenticatedSupabaseClient(requireWriteAccess) {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return {
      isAuthenticatedAdmin: true,
      supabase: createClient(SUPABASE_URL, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }),
    };
  }

  let adminPassword = process.env.HOSTELS_ADMIN_PASSWORD?.trim() || '';
  if (!adminPassword && requireWriteAccess && process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    adminPassword = (await rl.question('Enter Admin master password for Supabase migration: ')).trim();
    rl.close();
  }

  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  if (!adminPassword) {
    if (requireWriteAccess) {
      throw new Error(
        'Authentication required: set HOSTELS_ADMIN_PASSWORD or SUPABASE_SERVICE_ROLE_KEY (or run interactively) to write to Supabase.'
      );
    }
    return { isAuthenticatedAdmin: false, supabase: client };
  }

  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth-login`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'login', mode: 'admin', password: adminPassword }),
  });

  const payload = await res.json();
  if (!res.ok || !payload?.success || !payload?.session?.access_token) {
    throw new Error(`Admin Edge Auth failed (${res.status}): ${payload?.error || 'Unauthorized'}`);
  }

  const { error: sessErr } = await client.auth.setSession({
    access_token: payload.session.access_token,
    refresh_token: payload.session.refresh_token,
  });
  if (sessErr) {
    throw new Error(`Failed setting Admin JWT session: ${sessErr.message}`);
  }

  return { isAuthenticatedAdmin: true, supabase: client };
}

function createEmptyCheckpoint() {
  return {
    version: 2,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    systemConfigSynced: false,
    campusMapSynced: false,
    nextPageToken: '',
    completed: false,
    pagesCompleted: 0,
    evalsSyncedCount: 0,
    mediaRowsSyncedCount: 0,
    seenEvalIds: [],
    seenDeletedIds: [],
    seenMediaDocIds: [],
    seenMediaFixtureIds: [],
    indexFixtureIds: [],
  };
}

function loadCheckpoint() {
  if (!fs.existsSync(CHECKPOINT_PATH)) {
    return createEmptyCheckpoint();
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, 'utf8'));
    return {
      ...createEmptyCheckpoint(),
      ...parsed,
      seenEvalIds: Array.isArray(parsed.seenEvalIds) ? parsed.seenEvalIds : [],
      seenDeletedIds: Array.isArray(parsed.seenDeletedIds) ? parsed.seenDeletedIds : [],
      seenMediaDocIds: Array.isArray(parsed.seenMediaDocIds) ? parsed.seenMediaDocIds : [],
      seenMediaFixtureIds: Array.isArray(parsed.seenMediaFixtureIds)
        ? parsed.seenMediaFixtureIds
        : [],
      indexFixtureIds: Array.isArray(parsed.indexFixtureIds) ? parsed.indexFixtureIds : [],
    };
  } catch {
    return createEmptyCheckpoint();
  }
}

function saveCheckpointAtomically(checkpoint) {
  checkpoint.updatedAt = new Date().toISOString();
  const tmpPath = `${CHECKPOINT_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(checkpoint, null, 2), 'utf8');
  fs.renameSync(tmpPath, CHECKPOINT_PATH);
}

function addUniqueIds(targetArray, newIds) {
  const set = new Set(targetArray);
  for (const id of newIds) {
    if (id && !set.has(id)) {
      set.add(id);
      targetArray.push(id);
    }
  }
}

function decodeFirestoreValue(val) {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return String(val.timestampValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values || [];
    return arr.map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = decodeFirestoreValue(v);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(doc) {
  const docId = doc.name ? doc.name.split('/').pop() : '';
  const data = {};
  const fields = doc.fields || {};
  for (const [k, v] of Object.entries(fields)) {
    const decoded = decodeFirestoreValue(v);
    if (decoded !== undefined) data[k] = decoded;
  }
  return { docId, data, updateTime: doc.updateTime || new Date().toISOString() };
}

function maybeParseJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function makeQuotaError(body) {
  const err = new Error(
    `Firestore free-tier daily quota currently exhausted (HTTP 429).\nDetails: ${String(body).slice(0, 300)}`
  );
  err.code = 'FIRESTORE_QUOTA_EXCEEDED';
  return err;
}

async function fetchSingleFirestoreDoc(docId) {
  if (firestoreReadsCounter + 1 > MAX_FIRESTORE_READS) {
    throw makeQuotaError(`Safety cap reached (${firestoreReadsCounter}/${MAX_FIRESTORE_READS} reads)`);
  }
  const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/evaluations/${encodeURIComponent(docId)}`;
  const res = await fetch(url, { method: 'GET' });
  firestoreReadsCounter += 1;
  if (res.status === 404) return null;
  if (res.status === 429) {
    throw makeQuotaError(await res.text());
  }
  if (!res.ok) {
    throw new Error(`Firestore REST GET ${docId} failed HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return decodeFirestoreDoc(await res.json());
}

async function fetchFirestorePage(pageToken = '', pageSize = 300) {
  const remaining = MAX_FIRESTORE_READS - firestoreReadsCounter;
  if (remaining <= 0) {
    throw makeQuotaError(`Safety cap reached (${firestoreReadsCounter}/${MAX_FIRESTORE_READS} reads)`);
  }
  const effectiveSize = Math.min(pageSize, remaining);
  const url = new URL(
    `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/evaluations`
  );
  url.searchParams.set('pageSize', String(effectiveSize));
  if (pageToken) {
    url.searchParams.set('pageToken', pageToken);
  }

  const res = await fetch(url.toString(), { method: 'GET' });
  if (res.status === 429) {
    throw makeQuotaError(await res.text());
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Firestore REST error HTTP ${res.status}: ${body.slice(0, 400)}`);
  }

  const payload = await res.json();
  const batch = Array.isArray(payload.documents) ? payload.documents : [];
  firestoreReadsCounter += Math.max(1, batch.length);
  return {
    docs: batch.map(decodeFirestoreDoc),
    nextPageToken: payload.nextPageToken || '',
  };
}

function stripAndExtractInlineMedia(rawEval) {
  const inlineMedia = [];
  if (Array.isArray(rawEval.media)) {
    for (const item of rawEval.media) {
      if (item && typeof item.url === 'string' && item.url.startsWith('data:')) {
        inlineMedia.push(item);
      }
    }
  }

  const inlineHistoryMedia = {};
  const cleanedHistory = Array.isArray(rawEval.history)
    ? rawEval.history.map((ev) => {
        if (!ev || typeof ev !== 'object') return ev;
        const copy = { ...ev };
        if (typeof copy.photoUrl === 'string' && copy.photoUrl.startsWith('data:') && copy.id) {
          inlineHistoryMedia[copy.id] = [
            {
              id: `hm_${copy.id}`,
              type: 'image',
              url: copy.photoUrl,
              capturedAt: copy.timestamp || rawEval.updatedAt || new Date().toISOString(),
              capturedBy: copy.actorName,
            },
          ];
          delete copy.photoUrl;
        }
        if (Array.isArray(copy.media) && copy.media.length > 0 && copy.id) {
          const valid = copy.media.filter((m) => m && typeof m.url === 'string' && m.url.startsWith('data:'));
          if (valid.length > 0) {
            inlineHistoryMedia[copy.id] = [...(inlineHistoryMedia[copy.id] || []), ...valid];
          }
          delete copy.media;
        }
        return copy;
      })
    : [];

  let inlinePhotoBase64;
  let photoUrl = rawEval.photoUrl;
  if (typeof rawEval.photoBase64 === 'string' && rawEval.photoBase64.startsWith('data:')) {
    inlinePhotoBase64 = rawEval.photoBase64;
  }
  if (typeof photoUrl === 'string' && photoUrl.startsWith('data:')) {
    inlinePhotoBase64 = inlinePhotoBase64 || photoUrl;
    photoUrl = undefined;
  }

  let inlineClosureBase64;
  let inlineMaximoBase64;
  let inlineMaximoName;
  let inlineMaximoType;
  let inlineRejectionBase64;
  let cleanedTicket = rawEval.maintenanceTicket;
  if (cleanedTicket && typeof cleanedTicket === 'object') {
    cleanedTicket = { ...cleanedTicket };
    if (
      typeof cleanedTicket.closurePhotoBase64 === 'string' &&
      cleanedTicket.closurePhotoBase64.startsWith('data:')
    ) {
      inlineClosureBase64 = cleanedTicket.closurePhotoBase64;
      delete cleanedTicket.closurePhotoBase64;
    }
    if (
      typeof cleanedTicket.closurePhotoUrl === 'string' &&
      cleanedTicket.closurePhotoUrl.startsWith('data:')
    ) {
      inlineClosureBase64 = inlineClosureBase64 || cleanedTicket.closurePhotoUrl;
      delete cleanedTicket.closurePhotoUrl;
    }
    if (
      typeof cleanedTicket.maximoAttachmentBase64 === 'string' &&
      cleanedTicket.maximoAttachmentBase64.startsWith('data:')
    ) {
      inlineMaximoBase64 = cleanedTicket.maximoAttachmentBase64;
      inlineMaximoName = cleanedTicket.maximoAttachmentName;
      inlineMaximoType = cleanedTicket.maximoAttachmentType;
      delete cleanedTicket.maximoAttachmentBase64;
    }
    if (
      typeof cleanedTicket.maximoAttachmentUrl === 'string' &&
      cleanedTicket.maximoAttachmentUrl.startsWith('data:')
    ) {
      inlineMaximoBase64 = inlineMaximoBase64 || cleanedTicket.maximoAttachmentUrl;
      inlineMaximoName = inlineMaximoName || cleanedTicket.maximoAttachmentName;
      inlineMaximoType = inlineMaximoType || cleanedTicket.maximoAttachmentType;
      delete cleanedTicket.maximoAttachmentUrl;
    }
    if (
      typeof cleanedTicket.lastRejectionPhotoBase64 === 'string' &&
      cleanedTicket.lastRejectionPhotoBase64.startsWith('data:')
    ) {
      inlineRejectionBase64 = cleanedTicket.lastRejectionPhotoBase64;
      delete cleanedTicket.lastRejectionPhotoBase64;
    }
    if (
      typeof cleanedTicket.lastRejectionPhotoUrl === 'string' &&
      cleanedTicket.lastRejectionPhotoUrl.startsWith('data:')
    ) {
      inlineRejectionBase64 = inlineRejectionBase64 || cleanedTicket.lastRejectionPhotoUrl;
      delete cleanedTicket.lastRejectionPhotoUrl;
    }
  }

  const cleanedEval = {
    ...rawEval,
    photoBase64: undefined,
    photoUrl,
    media: undefined,
    history: cleanedHistory,
    maintenanceTicket: cleanedTicket,
  };

  const hasAnyInlineMedia =
    Boolean(inlinePhotoBase64) ||
    Boolean(inlineClosureBase64) ||
    Boolean(inlineMaximoBase64) ||
    Boolean(inlineRejectionBase64) ||
    inlineMedia.length > 0 ||
    Object.keys(inlineHistoryMedia).length > 0;

  const fallbackVault = hasAnyInlineMedia
    ? {
        fixtureId: rawEval.id,
        photoBase64: inlinePhotoBase64,
        closurePhotoBase64: inlineClosureBase64,
        maximoAttachmentBase64: inlineMaximoBase64,
        maximoAttachmentName: inlineMaximoName,
        maximoAttachmentType: inlineMaximoType,
        lastRejectionPhotoBase64: inlineRejectionBase64,
        media: inlineMedia,
        historyMediaById: inlineHistoryMedia,
        updatedAt: rawEval.updatedAt || new Date().toISOString(),
      }
    : null;

  return { cleanedEval, fallbackVault };
}

function buildVaultFromFirestoreMediaDoc(fixtureId, partData, updateTime) {
  const decodedMedia = maybeParseJson(partData.mediaJson || partData.media);
  const decodedHistoryMedia = maybeParseJson(
    partData.historyMediaByIdJson || partData.historyMediaById
  );

  return {
    fixtureId,
    photoBase64: partData.photoBase64 || undefined,
    closurePhotoBase64: partData.closurePhotoBase64 || undefined,
    maximoAttachmentBase64: partData.maximoAttachmentBase64 || undefined,
    maximoAttachmentName: partData.maximoAttachmentName || undefined,
    maximoAttachmentType: partData.maximoAttachmentType || undefined,
    lastRejectionPhotoBase64: partData.lastRejectionPhotoBase64 || undefined,
    media: Array.isArray(decodedMedia) ? decodedMedia : [],
    historyMediaById:
      decodedHistoryMedia && typeof decodedHistoryMedia === 'object' ? decodedHistoryMedia : {},
    updatedAt: partData.updatedAt || updateTime || new Date().toISOString(),
  };
}

function extractSystemConfigRows(docId, data, updateTime) {
  const rows = [];
  if (docId === 'GLOBAL_CAMPUS_MAP_CONFIG') {
    const buildingPositions =
      maybeParseJson(data.buildingPositionsJson || data.buildingPositions) || {};
    rows.push({
      key: 'campus_map_config',
      value: {
        groundImageUrl: data.groundImageUrl ?? null,
        groundScale: typeof data.groundScale === 'number' ? data.groundScale : 100,
        groundOffsetX: typeof data.groundOffsetX === 'number' ? data.groundOffsetX : 0,
        groundOffsetZ: typeof data.groundOffsetZ === 'number' ? data.groundOffsetZ : 0,
        groundRotation: typeof data.groundRotation === 'number' ? data.groundRotation : 0,
        groundOpacity: typeof data.groundOpacity === 'number' ? data.groundOpacity : 92,
        buildingPositions,
        updatedAt: data.updatedAt || updateTime,
      },
      updated_at: data.updatedAt || updateTime,
    });
  } else if (docId === 'GLOBAL_SYSTEM_CONFIG') {
    const structures = maybeParseJson(data.buildingStructuresJson || data.buildingStructures);
    const customFacilities = maybeParseJson(data.customFacilitiesJson || data.customFacilities);
    const featureFlags = maybeParseJson(data.featureFlagsJson || data.featureFlags);
    const auditLogs = maybeParseJson(data.auditLogsJson || data.auditLogs);
    const ts = data.updatedAt || updateTime;

    if (structures && typeof structures === 'object') {
      rows.push({
        key: 'building_structures',
        value: structures,
        updated_at: data.buildingStructuresUpdatedAt || ts,
      });
    }
    if (Array.isArray(customFacilities)) {
      rows.push({
        key: 'custom_facilities',
        value: customFacilities,
        updated_at: data.customFacilitiesUpdatedAt || ts,
      });
    }
    if (featureFlags && typeof featureFlags === 'object') {
      rows.push({
        key: 'feature_flags',
        value: featureFlags,
        updated_at: data.featureFlagsUpdatedAt || ts,
      });
    }
    if (Array.isArray(auditLogs)) {
      rows.push({
        key: 'audit_logs',
        value: auditLogs.slice(0, 100),
        updated_at: ts,
      });
    }
  }
  return rows;
}

function extractIndexFixtureIdsFromShard(data) {
  const ids = [];
  if (data?.buildingPacks && typeof data.buildingPacks === 'object') {
    for (const packVal of Object.values(data.buildingPacks)) {
      const parsed = maybeParseJson(packVal);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item.id === 'string') ids.push(item.id);
        }
      }
    }
  }
  if (data?.evaluationsMap && typeof data.evaluationsMap === 'object') {
    for (const id of Object.keys(data.evaluationsMap)) {
      if (id) ids.push(id);
    }
  }
  if (Array.isArray(data?.evaluations)) {
    for (const item of data.evaluations) {
      if (item && typeof item.id === 'string') ids.push(item.id);
    }
  }
  return ids;
}

function sanitizeEvaluationRowForConstraints(row) {
  const validStatuses = new Set(['operational', 'needs_maintenance', 'broken']);
  const bId = String(row.building_id || '').toUpperCase().trim();
  if (!/^B\d{2}$/.test(bId)) return null;
  return {
    ...row,
    id: String(row.id || '').slice(0, 120),
    building_id: bId,
    floor: Math.max(1, Math.min(30, Math.round(Number(row.floor) || 1))),
    wing_id: Math.max(1, Math.min(100, Math.round(Number(row.wing_id) || 1))),
    rating: Math.max(1, Math.min(5, Math.round(Number(row.rating) || 5))),
    status: validStatuses.has(row.status) ? row.status : 'operational',
    notes: row.notes != null ? String(row.notes).slice(0, 4000) : null,
    inspector_name: row.inspector_name != null ? String(row.inspector_name).slice(0, 150) : null,
  };
}

function sanitizeMediaRowForConstraints(row) {
  if (!row || typeof row.data_url !== 'string') return null;
  const cleanUrl = row.data_url.replace(/\s+/g, '');
  if (cleanUrl.length === 0 || cleanUrl.length > 2097152) {
    console.warn(`[WARN] Skipping media row ${row.fixture_id}/${row.slot_key}: invalid size (${cleanUrl.length} bytes)`);
    return null;
  }
  if (!SAFE_MEDIA_MIME_RE.test(cleanUrl)) {
    console.warn(`[WARN] Skipping media row ${row.fixture_id}/${row.slot_key}: disallowed MIME prefix (${cleanUrl.slice(0, 40)})`);
    return null;
  }
  return {
    ...row,
    fixture_id: String(row.fixture_id || '').slice(0, 120),
    slot_key: String(row.slot_key || '').slice(0, 160),
    data_url: cleanUrl,
  };
}

function extractAuditLogRows(docId, data) {
  if (docId !== 'GLOBAL_SYSTEM_CONFIG') return [];
  const auditLogs = maybeParseJson(data.auditLogsJson || data.auditLogs);
  if (!Array.isArray(auditLogs)) return [];
  const validRoles = new Set(['admin', 'leader', 'maintenance', 'impersonated']);
  return auditLogs
    .filter((entry) => entry && typeof entry === 'object' && entry.id)
    .map((entry) => ({
      id: String(entry.id).slice(0, 120),
      timestamp: entry.timestamp || new Date().toISOString(),
      actor_name: String(entry.actorName || 'النظام').slice(0, 120),
      actor_role: validRoles.has(entry.actorRole) ? entry.actorRole : 'admin',
      building_id: String(entry.buildingId || 'ALL').slice(0, 24),
      action: String(entry.action || 'cloud_sync').slice(0, 64),
      details: String(entry.details || '').slice(0, 1000),
    }));
}

async function upsertInBatches(supabase, table, rows, onConflict, batchSize, label) {
  let uploaded = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict });
    if (error) {
      console.warn(`[WARN] Batch upsert failed on ${label} (${error.message}) — retrying individually...`);
      for (const single of chunk) {
        const { error: singleErr } = await supabase.from(table).upsert([single], { onConflict });
        if (singleErr) {
          console.error(
            `[SKIP_ROW] Failed row in ${label} (id=${single.id || single.fixture_id || single.key}): ${singleErr.message}`
          );
        } else {
          uploaded += 1;
        }
      }
    } else {
      uploaded += chunk.length;
    }
  }
  return uploaded;
}

async function processDocsAndUpsert(supabase, docs) {
  const evalRows = [];
  const mediaRowMap = new Map();
  const systemConfigRows = [];
  const auditLogRows = [];
  const evalIds = [];
  const deletedIds = [];
  const mediaDocIds = [];
  const mediaFixtureIds = [];
  const indexFixtureIds = [];

  for (const { docId, data, updateTime } of docs) {
    if (docId === 'GLOBAL_CAMPUS_LIGHT_INDEX' || docId.startsWith('GLOBAL_CAMPUS_LIGHT_INDEX_')) {
      indexFixtureIds.push(...extractIndexFixtureIdsFromShard(data));
      continue;
    }

    if (docId === 'GLOBAL_CAMPUS_MAP_CONFIG' || docId === 'GLOBAL_SYSTEM_CONFIG') {
      systemConfigRows.push(...extractSystemConfigRows(docId, data, updateTime));
      auditLogRows.push(...extractAuditLogRows(docId, data));
      continue;
    }

    if (docId.startsWith('MEDIA_')) {
      const basePartMatch = docId.match(/^MEDIA_(.+?)(?:_PART_\d+)?$/);
      const fixtureId = data.fixtureId || (basePartMatch ? basePartMatch[1] : '');
      if (!fixtureId) continue;

      mediaDocIds.push(docId);
      mediaFixtureIds.push(fixtureId);
      const vault = buildVaultFromFirestoreMediaDoc(fixtureId, data, updateTime);
      const rows = vaultToMediaRows(fixtureId, vault, vault.updatedAt);
      for (const r of rows) {
        const cleanMedia = sanitizeMediaRowForConstraints(r);
        if (cleanMedia) {
          mediaRowMap.set(`${cleanMedia.fixture_id}::${cleanMedia.slot_key}`, cleanMedia);
        }
      }
      continue;
    }

    const buildingId = data.buildingId;
    if (
      typeof buildingId === 'string' &&
      buildingId >= 'B00' &&
      buildingId <= 'B99' &&
      !docId.startsWith('GLOBAL_')
    ) {
      const fullEval = { ...data, id: data.id || docId };
      const { cleanedEval, fallbackVault } = stripAndExtractInlineMedia(fullEval);
      const safeRow = sanitizeEvaluationRowForConstraints(evaluationToRow(cleanedEval));
      if (safeRow) {
        evalRows.push(safeRow);
        if (cleanedEval.isDeleted) {
          deletedIds.push(cleanedEval.id);
        } else {
          evalIds.push(cleanedEval.id);
        }
      }
      if (fallbackVault) {
        mediaFixtureIds.push(fallbackVault.fixtureId);
        const rows = vaultToMediaRows(
          fallbackVault.fixtureId,
          fallbackVault,
          fallbackVault.updatedAt
        );
        for (const r of rows) {
          const cleanMedia = sanitizeMediaRowForConstraints(r);
          if (cleanMedia) {
            mediaRowMap.set(`${cleanMedia.fixture_id}::${cleanMedia.slot_key}`, cleanMedia);
          }
        }
      }
    }
  }

  const mediaRows = Array.from(mediaRowMap.values());

  if (evalRows.length > 0) {
    await upsertInBatches(supabase, 'evaluations', evalRows, 'id', 100, 'evaluations');
  }
  if (mediaRows.length > 0) {
    await upsertInBatches(
      supabase,
      'facility_media',
      mediaRows,
      'fixture_id,slot_key',
      20,
      'facility_media'
    );
  }
  if (systemConfigRows.length > 0) {
    await upsertInBatches(supabase, 'system_config', systemConfigRows, 'key', 20, 'system_config');
  }
  if (auditLogRows.length > 0) {
    const { error: alErr } = await supabase
      .from('audit_logs')
      .upsert(auditLogRows, { onConflict: 'id', ignoreDuplicates: true });
    if (alErr) {
      console.warn(`[WARN] audit_logs sync skipped: ${alErr.message}`);
    }
  }

  return {
    evalsCount: evalRows.length,
    mediaCount: mediaRows.length,
    configsCount: systemConfigRows.length,
    evalIds,
    deletedIds,
    mediaDocIds,
    mediaFixtureIds,
    indexFixtureIds,
  };
}

async function fetchAllFromSupabasePaginated(supabase, table, selectCols, orderCol) {
  const all = [];
  const PAGE_SIZE = 1000;
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(selectCols)
      .order(orderCol, { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`Supabase audit query on ${table} failed: ${error.message}`);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return all;
}

async function runVerificationAudit(supabase, checkpoint, isAuthenticatedAdmin = true) {
  console.log('\n=== Supabase Reconciliation & Parity Audit ===');

  const evalRows = await fetchAllFromSupabasePaginated(
    supabase,
    'evaluations',
    'id, building_id, has_photo, media_count, ticket_status, is_deleted, updated_at',
    'id'
  );
  let mediaRows = [];
  if (isAuthenticatedAdmin) {
    mediaRows = await fetchAllFromSupabasePaginated(
      supabase,
      'facility_media',
      'fixture_id, slot_key',
      'fixture_id'
    );
  } else {
    console.log('Media audit notice    : anonymous mode (provide HOSTELS_ADMIN_PASSWORD to audit facility_media)');
  }
  const { data: configRows, error: cfgErr } = await supabase
    .from('system_config')
    .select('key, updated_at')
    .order('key', { ascending: true });
  if (cfgErr) throw new Error(`Supabase system_config audit failed: ${cfgErr.message}`);

  const evalById = new Map(evalRows.map((r) => [r.id, r]));
  const mediaCountByFixture = new Map();
  for (const mr of mediaRows) {
    mediaCountByFixture.set(mr.fixture_id, (mediaCountByFixture.get(mr.fixture_id) || 0) + 1);
  }

  const activeEvals = evalRows.filter((r) => !r.is_deleted);
  const deletedEvals = evalRows.filter((r) => r.is_deleted);
  const buildingCounts = {};
  const ticketCounts = {};
  for (const r of activeEvals) {
    buildingCounts[r.building_id] = (buildingCounts[r.building_id] || 0) + 1;
    if (r.ticket_status) {
      ticketCounts[r.ticket_status] = (ticketCounts[r.ticket_status] || 0) + 1;
    }
  }

  const expectedEvalIds = checkpoint?.seenEvalIds || [];
  const missingSeenEvals = expectedEvalIds.filter((id) => !evalById.has(id));
  const indexIds = checkpoint?.indexFixtureIds || [];
  const missingIndexIds = indexIds.filter((id) => !evalById.has(id));

  const missingMediaFixtures = activeEvals
    .filter((r) => (r.has_photo || (r.media_count || 0) > 0) && !mediaCountByFixture.has(r.id))
    .map((r) => r.id);

  const presentConfigKeys = (configRows || []).map((c) => c.key);
  const expectedConfigKeys = [
    'building_structures',
    'custom_facilities',
    'feature_flags',
    'campus_map_config',
    'site_maintenance',
  ];
  const missingConfigKeys = expectedConfigKeys.filter((k) => !presentConfigKeys.includes(k));

  console.log(`Evaluations total     : ${evalRows.length} (active: ${activeEvals.length}, deleted: ${deletedEvals.length})`);
  console.log(`Media rows total      : ${mediaRows.length} across ${mediaCountByFixture.size} fixtures`);
  console.log(`Tickets breakdown     : ${JSON.stringify(ticketCounts)}`);
  console.log(`Buildings represented : ${Object.keys(buildingCounts).length} (${Object.keys(buildingCounts).sort().join(', ') || 'none'})`);
  console.log(`System config keys    : ${presentConfigKeys.join(', ') || 'none'}`);
  if (missingConfigKeys.length > 0) {
    console.log(`[WARN] Missing system_config keys: ${missingConfigKeys.join(', ')}`);
  }
  if (checkpoint) {
    console.log(
      `Checkpoint parity     : ${missingSeenEvals.length} missing evals out of ${expectedEvalIds.length} seen; ${missingIndexIds.length} index drift IDs out of ${indexIds.length}`
    );
  }
  if (!isAuthenticatedAdmin) {
    console.log('Media integrity check : skipped in anonymous audit mode.');
  } else if (missingMediaFixtures.length > 0) {
    console.log(
      `[WARN] ${missingMediaFixtures.length} evaluation(s) expect media but have 0 facility_media rows: ${missingMediaFixtures.slice(0, 20).join(', ')}`
    );
  } else {
    console.log('Media integrity check : 0 orphaned media flags.');
  }

  return {
    totalEvals: evalRows.length,
    activeEvals: activeEvals.length,
    mediaRows: mediaRows.length,
    missingSeenEvals: missingSeenEvals.length,
    missingIndexIds: missingIndexIds.length,
    missingMediaFixtures: missingMediaFixtures.length,
    presentConfigKeys,
    missingConfigKeys,
  };
}

async function importFromJsonBackup(supabase, jsonFilePath) {
  const resolved = path.resolve(process.cwd(), jsonFilePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`JSON backup file not found: ${resolved}`);
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const rawEvaluations = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.evaluations)
    ? parsed.evaluations
    : [];

  console.log(`=== JSON Backup -> Supabase Import (${resolved}) ===`);
  console.log(`Records in JSON: ${rawEvaluations.length}`);

  // Fetch existing updated_at from Supabase to guarantee monotonic non-regression
  const existingRows = await fetchAllFromSupabasePaginated(
    supabase,
    'evaluations',
    'id, updated_at, maintenance_ticket, history, status, defects, notes, rating',
    'id'
  );
  const existingMap = new Map(existingRows.map((r) => [r.id, r]));

  const evalRowsToUpsert = [];
  const mediaRowsMap = new Map();
  let skippedOlderCount = 0;

  for (const rawEval of rawEvaluations) {
    if (!rawEval || !rawEval.id || !rawEval.buildingId) continue;
    const { cleanedEval, fallbackVault } = stripAndExtractInlineMedia(rawEval);

    const existingRow = existingMap.get(cleanedEval.id);
    if (existingRow) {
      const existingUpdated = Date.parse(existingRow.updated_at || '') || 0;
      const incomingUpdated = Date.parse(cleanedEval.updatedAt || '') || 0;
      const existingEvalLike = {
        ...cleanedEval,
        status: existingRow.status,
        defects: existingRow.defects || [],
        notes: existingRow.notes || '',
        rating: existingRow.rating || 5,
        history: existingRow.history || [],
        maintenanceTicket: existingRow.maintenance_ticket || undefined,
        updatedAt: existingRow.updated_at,
      };
      const winner = pickNewerEvaluation(existingEvalLike, cleanedEval);
      if (winner === existingEvalLike && existingUpdated >= incomingUpdated) {
        skippedOlderCount++;
      } else {
        evalRowsToUpsert.push(evaluationToRow(winner));
      }
    } else {
      evalRowsToUpsert.push(evaluationToRow(cleanedEval));
    }

    if (fallbackVault) {
      for (const r of vaultToMediaRows(fallbackVault.fixtureId, fallbackVault, fallbackVault.updatedAt)) {
        mediaRowsMap.set(`${r.fixture_id}::${r.slot_key}`, r);
      }
    }
  }

  // Optional mediaVaults & systemConfig in structured JSON backups
  if (!Array.isArray(parsed) && Array.isArray(parsed?.mediaVaults)) {
    for (const v of parsed.mediaVaults) {
      if (v?.fixtureId) {
        for (const r of vaultToMediaRows(v.fixtureId, v, v.updatedAt)) {
          mediaRowsMap.set(`${r.fixture_id}::${r.slot_key}`, r);
        }
      }
    }
  }

  const configRows = [];
  if (!Array.isArray(parsed) && parsed?.systemConfig && typeof parsed.systemConfig === 'object') {
    for (const [k, v] of Object.entries(parsed.systemConfig)) {
      if (v !== undefined) {
        configRows.push({ key: k, value: v, updated_at: new Date().toISOString() });
      }
    }
  }

  if (evalRowsToUpsert.length > 0) {
    await upsertInBatches(supabase, 'evaluations', evalRowsToUpsert, 'id', 100, 'evaluations');
  }
  const mediaRows = Array.from(mediaRowsMap.values());
  if (mediaRows.length > 0) {
    await upsertInBatches(
      supabase,
      'facility_media',
      mediaRows,
      'fixture_id,slot_key',
      20,
      'facility_media'
    );
  }
  if (configRows.length > 0) {
    await upsertInBatches(supabase, 'system_config', configRows, 'key', 20, 'system_config');
  }

  console.log(
    `[Import Complete] Upserted ${evalRowsToUpsert.length} evals (preserved newer cloud state for ${skippedOlderCount}), ${mediaRows.length} media rows, ${configRows.length} system_config keys.`
  );
  await runVerificationAudit(supabase, null);
}

function appendDocsToMirror(mirrorPath, docs) {
  if (!mirrorPath || !Array.isArray(docs) || docs.length === 0) return;
  fs.mkdirSync(path.dirname(mirrorPath), { recursive: true });
  const lines = docs.map((d) => JSON.stringify(d)).join('\n') + '\n';
  fs.appendFileSync(mirrorPath, lines, 'utf8');
}

async function runStreamingFirestoreMigration(supabase, resetCheckpoint, mirrorPath = '') {
  if (resetCheckpoint && fs.existsSync(CHECKPOINT_PATH)) {
    fs.unlinkSync(CHECKPOINT_PATH);
    console.log('[Checkpoint] Cleared previous checkpoint; starting fresh.');
  }

  const checkpoint = loadCheckpoint();
  console.log('=== Zero-Data-Loss Streaming Firestore -> Supabase Migration ===');
  console.log(`Source Firebase project : ${FIREBASE_PROJECT_ID}`);
  console.log(`Target Supabase endpoint: ${SUPABASE_URL}`);
  console.log(`Firestore read safety cap: ${MAX_FIRESTORE_READS} reads`);
  if (mirrorPath) {
    console.log(`Local NDJSON raw mirror : ${mirrorPath}`);
  }
  if (checkpoint.pagesCompleted > 0 || checkpoint.systemConfigSynced) {
    console.log(
      `[Resume] Resuming from checkpoint: ${checkpoint.pagesCompleted} pages, ${checkpoint.evalsSyncedCount} evals, ${checkpoint.mediaRowsSyncedCount} media rows already synced.`
    );
  }

  try {
    // 1. Fetch critical singleton config docs first
    if (!checkpoint.systemConfigSynced) {
      const sysDoc = await fetchSingleFirestoreDoc('GLOBAL_SYSTEM_CONFIG');
      if (sysDoc) {
        appendDocsToMirror(mirrorPath, [sysDoc]);
        await processDocsAndUpsert(supabase, [sysDoc]);
        console.log('[Firestore -> Supabase] Synced GLOBAL_SYSTEM_CONFIG');
      }
      checkpoint.systemConfigSynced = true;
      saveCheckpointAtomically(checkpoint);
    }

    if (!checkpoint.campusMapSynced) {
      const mapDoc = await fetchSingleFirestoreDoc('GLOBAL_CAMPUS_MAP_CONFIG');
      if (mapDoc) {
        appendDocsToMirror(mirrorPath, [mapDoc]);
        await processDocsAndUpsert(supabase, [mapDoc]);
        console.log('[Firestore -> Supabase] Synced GLOBAL_CAMPUS_MAP_CONFIG');
      }
      checkpoint.campusMapSynced = true;
      saveCheckpointAtomically(checkpoint);
    }

    // 2. Stream collection pages and commit checkpoint atomically after EVERY page
    while (!checkpoint.completed) {
      const { docs, nextPageToken } = await fetchFirestorePage(checkpoint.nextPageToken, 300);
      if (docs.length === 0) {
        checkpoint.completed = true;
        checkpoint.nextPageToken = '';
        saveCheckpointAtomically(checkpoint);
        break;
      }

      appendDocsToMirror(mirrorPath, docs);
      const pageRes = await processDocsAndUpsert(supabase, docs);
      checkpoint.pagesCompleted += 1;
      checkpoint.evalsSyncedCount += pageRes.evalsCount;
      checkpoint.mediaRowsSyncedCount += pageRes.mediaCount;
      checkpoint.nextPageToken = nextPageToken;
      if (!nextPageToken) {
        checkpoint.completed = true;
      }

      addUniqueIds(checkpoint.seenEvalIds, pageRes.evalIds);
      addUniqueIds(checkpoint.seenDeletedIds, pageRes.deletedIds);
      addUniqueIds(checkpoint.seenMediaDocIds, pageRes.mediaDocIds);
      addUniqueIds(checkpoint.seenMediaFixtureIds, pageRes.mediaFixtureIds);
      addUniqueIds(checkpoint.indexFixtureIds, pageRes.indexFixtureIds);

      saveCheckpointAtomically(checkpoint);
      console.log(
        `[Page ${checkpoint.pagesCompleted}] Docs=${docs.length} | +${pageRes.evalsCount} evals, +${pageRes.mediaCount} media rows, +${pageRes.configsCount} configs | Firestore reads: ${firestoreReadsCounter}/${MAX_FIRESTORE_READS}`
      );
    }

    console.log(`\nAll Firestore pages streamed & committed to Supabase. Total Firestore reads used: ${firestoreReadsCounter}.`);
    await runVerificationAudit(supabase, checkpoint);
  } catch (err) {
    if (err.code === 'FIRESTORE_QUOTA_EXCEEDED') {
      saveCheckpointAtomically(checkpoint);
      console.error('\n[PAUSED - QUOTA EXHAUSTED] ' + err.message);
      console.error(
        `Checkpoint preserved cleanly at ${CHECKPOINT_PATH}: ${checkpoint.pagesCompleted} pages, ${checkpoint.evalsSyncedCount} evals, ${checkpoint.mediaRowsSyncedCount} media rows synced so far.`
      );
      console.error(
        'Re-run `npm run migrate:firestore` after Firebase daily quota resets to resume from the exact next page with zero data loss.'
      );
      process.exit(2);
    }
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const resetCheckpoint = args.includes('--reset-checkpoint');
  const verifyOnly = args.includes('--verify');
  const fromJsonIdx = args.indexOf('--from-json');
  const fromJsonPath = fromJsonIdx !== -1 ? args[fromJsonIdx + 1] : null;
  const mirrorIdx = args.indexOf('--mirror-path');
  const mirrorPath = mirrorIdx !== -1 ? args[mirrorIdx + 1] : '';

  const { isAuthenticatedAdmin, supabase } = await createAuthenticatedSupabaseClient(!verifyOnly);

  if (verifyOnly) {
    const checkpoint = fs.existsSync(CHECKPOINT_PATH) ? loadCheckpoint() : null;
    await runVerificationAudit(supabase, checkpoint, isAuthenticatedAdmin);
    return;
  }

  if (fromJsonPath) {
    await importFromJsonBackup(supabase, fromJsonPath);
    return;
  }

  await runStreamingFirestoreMigration(supabase, resetCheckpoint, mirrorPath);
}

main().catch((err) => {
  console.error('[FATAL] Migration failed:', err);
  process.exit(1);
});
