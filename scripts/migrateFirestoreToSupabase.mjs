#!/usr/bin/env node
// ============================================================================
// Idempotent Firestore REST -> Supabase PostgreSQL Migration & Backfill Script
// Run via: npm run migrate:firestore
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { evaluationToRow, vaultToMediaRows } from '../src/utils/supabaseMappers.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const FIREBASE_PROJECT_ID =
  process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'hostelseval';
const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL || 'https://lukqxgizskuavcbbcmib.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_6YaCxkyE-wtKIhViUPsZlQ_dqA_6IUZ';

function resolveWriteGateSecret() {
  if (process.env.HOSTELS_WRITE_SECRET) {
    return process.env.HOSTELS_WRITE_SECRET.trim();
  }
  const gatePath = path.join(ROOT_DIR, 'src', 'utils', 'securityGate.ts');
  const gateSource = fs.readFileSync(gatePath, 'utf8');
  const maskMatch = gateSource.match(/const\s+GATE_MASK\s*=\s*\[([^\]]+)\]/);
  const payloadMatch = gateSource.match(/const\s+GATE_PAYLOAD_BYTES\s*=\s*\[([\s\S]*?)\]/);
  if (!maskMatch || !payloadMatch) {
    throw new Error('Unable to parse security gate schedule from src/utils/securityGate.ts');
  }
  const mask = maskMatch[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((n) => Number(n));
  const payload = payloadMatch[1]
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((n) => Number(n));

  return payload
    .map((val, idx) => {
      const m = mask[idx % mask.length];
      const rot = ((val >> 3) | ((val & 0x07) << 5)) & 0xff;
      return String.fromCharCode(rot ^ m);
    })
    .join('');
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

async function fetchAllFirestoreDocs() {
  const docs = [];
  let pageToken = '';
  let page = 0;

  while (true) {
    page += 1;
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/evaluations`
    );
    url.searchParams.set('pageSize', '200');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const res = await fetch(url.toString(), { method: 'GET' });
    if (res.status === 429) {
      const body = await res.text();
      const err = new Error(
        `Firestore free-tier daily quota currently exhausted (HTTP 429). Retry after Firebase daily quota reset.\nDetails: ${body.slice(0, 300)}`
      );
      err.code = 'FIRESTORE_QUOTA_EXCEEDED';
      throw err;
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Firestore REST error HTTP ${res.status}: ${body.slice(0, 400)}`);
    }

    const payload = await res.json();
    const batch = Array.isArray(payload.documents) ? payload.documents : [];
    for (const rawDoc of batch) {
      docs.push(decodeFirestoreDoc(rawDoc));
    }
    console.log(`[Firestore] Fetched page ${page}: ${batch.length} docs (total: ${docs.length})`);

    if (!payload.nextPageToken || batch.length === 0) {
      break;
    }
    pageToken = payload.nextPageToken;
  }

  return docs;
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
        return copy;
      })
    : [];

  let inlinePhotoBase64;
  let photoUrl = rawEval.photoUrl;
  if (typeof photoUrl === 'string' && photoUrl.startsWith('data:')) {
    inlinePhotoBase64 = photoUrl;
    photoUrl = undefined;
  }

  let inlineClosureBase64;
  let cleanedTicket = rawEval.maintenanceTicket;
  if (cleanedTicket && typeof cleanedTicket === 'object') {
    cleanedTicket = { ...cleanedTicket };
    if (
      typeof cleanedTicket.closurePhotoUrl === 'string' &&
      cleanedTicket.closurePhotoUrl.startsWith('data:')
    ) {
      inlineClosureBase64 = cleanedTicket.closurePhotoUrl;
      delete cleanedTicket.closurePhotoUrl;
    }
    if (
      typeof cleanedTicket.maximoAttachmentUrl === 'string' &&
      cleanedTicket.maximoAttachmentUrl.startsWith('data:')
    ) {
      delete cleanedTicket.maximoAttachmentUrl;
    }
    if (
      typeof cleanedTicket.lastRejectionPhotoUrl === 'string' &&
      cleanedTicket.lastRejectionPhotoUrl.startsWith('data:')
    ) {
      delete cleanedTicket.lastRejectionPhotoUrl;
    }
  }

  const cleanedEval = {
    ...rawEval,
    photoUrl,
    media: undefined,
    history: cleanedHistory,
    maintenanceTicket: cleanedTicket,
  };

  const hasAnyInlineMedia =
    Boolean(inlinePhotoBase64) ||
    Boolean(inlineClosureBase64) ||
    inlineMedia.length > 0 ||
    Object.keys(inlineHistoryMedia).length > 0;

  const fallbackVault = hasAnyInlineMedia
    ? {
        fixtureId: rawEval.id,
        photoBase64: inlinePhotoBase64,
        closurePhotoBase64: inlineClosureBase64,
        media: inlineMedia,
        historyMediaById: inlineHistoryMedia,
        updatedAt: rawEval.updatedAt || new Date().toISOString(),
      }
    : null;

  return { cleanedEval, fallbackVault };
}

function mergeMediaVaultPart(target, partData) {
  const decodedMedia = maybeParseJson(partData.mediaJson || partData.media);
  const decodedHistoryMedia = maybeParseJson(partData.historyMediaByIdJson || partData.historyMediaById);

  if (partData.photoBase64 && !target.photoBase64) {
    target.photoBase64 = partData.photoBase64;
  }
  if (partData.closurePhotoBase64 && !target.closurePhotoBase64) {
    target.closurePhotoBase64 = partData.closurePhotoBase64;
  }
  if (partData.maximoAttachmentBase64 && !target.maximoAttachmentBase64) {
    target.maximoAttachmentBase64 = partData.maximoAttachmentBase64;
    target.maximoAttachmentName = partData.maximoAttachmentName || target.maximoAttachmentName;
    target.maximoAttachmentType = partData.maximoAttachmentType || target.maximoAttachmentType;
  }
  if (partData.lastRejectionPhotoBase64 && !target.lastRejectionPhotoBase64) {
    target.lastRejectionPhotoBase64 = partData.lastRejectionPhotoBase64;
  }
  if (Array.isArray(decodedMedia)) {
    const existingIds = new Set((target.media || []).map((m) => m.id));
    for (const item of decodedMedia) {
      if (item && (!item.id || !existingIds.has(item.id))) {
        target.media = target.media || [];
        target.media.push(item);
        if (item.id) existingIds.add(item.id);
      }
    }
  }
  if (decodedHistoryMedia && typeof decodedHistoryMedia === 'object') {
    target.historyMediaById = target.historyMediaById || {};
    for (const [evId, arr] of Object.entries(decodedHistoryMedia)) {
      if (Array.isArray(arr) && !target.historyMediaById[evId]) {
        target.historyMediaById[evId] = arr;
      }
    }
  }
  if (partData.updatedAt && (!target.updatedAt || partData.updatedAt > target.updatedAt)) {
    target.updatedAt = partData.updatedAt;
  }
}

async function upsertInBatches(supabase, table, rows, onConflict, batchSize, label) {
  let uploaded = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { error } = await supabase.from(table).upsert(chunk, { onConflict });
    if (error) {
      throw new Error(`Failed upserting ${label} batch ${i}-${i + chunk.length}: ${error.message}`);
    }
    uploaded += chunk.length;
    console.log(`[Supabase] Upserted ${uploaded}/${rows.length} ${label}`);
  }
  return uploaded;
}

async function main() {
  console.log('=== Firestore -> Supabase Migration ===');
  console.log(`Source Firebase project : ${FIREBASE_PROJECT_ID}`);
  console.log(`Target Supabase endpoint: ${SUPABASE_URL}`);

  const writeSecret = resolveWriteGateSecret();
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { 'x-hostels-secret': writeSecret } },
  });

  let docs;
  try {
    docs = await fetchAllFirestoreDocs();
  } catch (err) {
    if (err.code === 'FIRESTORE_QUOTA_EXCEEDED') {
      console.error('\n[BLOCKED] ' + err.message);
      console.error(
        'Tip: Once Firebase resets its daily quota, run `npm run migrate:firestore` again.\n' +
          'Or, if you already have the full dataset cached in the Admin browser, use Admin -> Cloud Sync -> "مزامنة ورفع كافة البيانات إلى Supabase الآن".'
      );
      process.exit(2);
    }
    throw err;
  }

  const evalRows = [];
  const mediaVaultsByFixture = new Map();
  const systemConfigRows = [];

  for (const { docId, data, updateTime } of docs) {
    if (docId === 'GLOBAL_CAMPUS_LIGHT_INDEX' || docId.startsWith('GLOBAL_CAMPUS_LIGHT_INDEX_')) {
      continue;
    }

    if (docId === 'GLOBAL_CAMPUS_MAP_CONFIG') {
      const buildingPositions = maybeParseJson(data.buildingPositionsJson || data.buildingPositions) || {};
      systemConfigRows.push({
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
      continue;
    }

    if (docId === 'GLOBAL_SYSTEM_CONFIG') {
      const structures = maybeParseJson(data.buildingStructuresJson || data.buildingStructures);
      const customFacilities = maybeParseJson(data.customFacilitiesJson || data.customFacilities);
      const featureFlags = maybeParseJson(data.featureFlagsJson || data.featureFlags);
      const auditLogs = maybeParseJson(data.auditLogsJson || data.auditLogs);
      const ts = data.updatedAt || updateTime;

      if (structures && typeof structures === 'object') {
        systemConfigRows.push({ key: 'building_structures', value: structures, updated_at: ts });
      }
      if (Array.isArray(customFacilities)) {
        systemConfigRows.push({ key: 'custom_facilities', value: customFacilities, updated_at: ts });
      }
      if (featureFlags && typeof featureFlags === 'object') {
        systemConfigRows.push({ key: 'feature_flags', value: featureFlags, updated_at: ts });
      }
      if (Array.isArray(auditLogs)) {
        systemConfigRows.push({ key: 'audit_logs', value: auditLogs.slice(0, 100), updated_at: ts });
      }
      continue;
    }

    if (docId.startsWith('MEDIA_')) {
      const basePartMatch = docId.match(/^MEDIA_(.+?)(?:_PART_\d+)?$/);
      const fixtureId = data.fixtureId || (basePartMatch ? basePartMatch[1] : '');
      if (!fixtureId) continue;

      if (!mediaVaultsByFixture.has(fixtureId)) {
        mediaVaultsByFixture.set(fixtureId, {
          fixtureId,
          media: [],
          historyMediaById: {},
          updatedAt: data.updatedAt || updateTime,
        });
      }
      mergeMediaVaultPart(mediaVaultsByFixture.get(fixtureId), data);
      continue;
    }

    // Regular evaluation document (B01..B34 etc.)
    const buildingId = data.buildingId;
    if (
      typeof buildingId === 'string' &&
      buildingId >= 'B00' &&
      buildingId <= 'B99' &&
      !docId.startsWith('GLOBAL_')
    ) {
      const { cleanedEval, fallbackVault } = stripAndExtractInlineMedia({
        ...data,
        id: data.id || docId,
      });
      evalRows.push(evaluationToRow(cleanedEval));
      if (fallbackVault) {
        if (!mediaVaultsByFixture.has(fallbackVault.fixtureId)) {
          mediaVaultsByFixture.set(fallbackVault.fixtureId, fallbackVault);
        } else {
          mergeMediaVaultPart(mediaVaultsByFixture.get(fallbackVault.fixtureId), fallbackVault);
        }
      }
    }
  }

  // Deduplicate media rows by (fixture_id, slot_key)
  const mediaRowMap = new Map();
  for (const [fixtureId, vault] of mediaVaultsByFixture.entries()) {
    const rows = vaultToMediaRows(fixtureId, vault, vault.updatedAt || new Date().toISOString());
    for (const r of rows) {
      mediaRowMap.set(`${r.fixture_id}::${r.slot_key}`, r);
    }
  }
  const mediaRows = Array.from(mediaRowMap.values());

  console.log(
    `[Summary] Prepared ${evalRows.length} evaluations, ${mediaRows.length} media rows, ${systemConfigRows.length} system_config entries.`
  );

  if (evalRows.length > 0) {
    await upsertInBatches(supabase, 'evaluations', evalRows, 'id', 100, 'evaluations');
  }
  if (mediaRows.length > 0) {
    await upsertInBatches(
      supabase,
      'facility_media',
      mediaRows,
      'fixture_id,slot_key',
      25,
      'facility_media'
    );
  }
  if (systemConfigRows.length > 0) {
    await upsertInBatches(supabase, 'system_config', systemConfigRows, 'key', 20, 'system_config');
  }

  console.log('Migration to Supabase completed successfully.');
}

main().catch((err) => {
  console.error('[FATAL] Migration failed:', err);
  process.exit(1);
});
