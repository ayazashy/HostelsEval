// ============================================================================
// HostelsEval — Supabase PostgreSQL Data, Media & Realtime Sync Service
// Preserves 100% of exported API signatures for seamless compatibility
// Features: Infinite PostgREST reads, On-Demand Media Loading, RLS Secret Gate
// ============================================================================

import {
  supabase,
  publicAnonSupabase,
  SUPABASE_URL,
  invokeAuthEdgeFunction,
} from './dataConnector';
import {
  sanitizeSafeHttpUrl,
  sanitizeCsvCell,
} from '../utils/urlSanitizer';
import {
  FixtureEvaluation,
  EvaluationHistoryEntry,
  CampusMapConfig,
  BuildingStructure,
  FacilityCategoryConfig,
  AdminFeatureFlags,
  AuditLogEntry,
  FacilityHistoryEvent,
  FacilityMediaItem,
  FacilityMediaMeta,
  FacilityMediaVaultDoc,
  MaintenanceTicketInfo,
  MaintenanceTicketStatus,
  SiteMaintenanceConfig,
} from '../types/hostel';
import {
  DEFAULT_SITE_MAINTENANCE_CONFIG,
  normalizeSiteMaintenanceConfig,
} from '../utils/maintenanceGate';
import {
  resolveEvaluationDepartment,
  isCleaningOrPestTicket,
  resolveFixtureDisplayName,
} from '../config/facilityTemplates';
import {
  getActiveCallerRole,
  checkActiveLeaderAuth,
  checkIsAdminUnlocked,
  isCallerAuthenticated,
} from '../utils/sessionStore';
import { runWithNetworkProgress } from '../utils/networkProgressStore';
import { MAX_SINGLE_FILE_BASE64_BYTES } from '../utils/imageCompressor';
import {
  pickNewerEvaluation,
  mergeEvaluationsMonotonically,
  preventTicketStatusRegression,
  buildQuotaSafeLocalCacheSnapshot,
} from '../utils/evaluationSyncEngine';
import {
  EvaluationRow,
  FacilityMediaRow,
  evaluationToRow,
  rowToEvaluation,
  vaultToMediaRows,
  mediaRowsToVault,
} from '../utils/supabaseMappers';

export { pickNewerEvaluation, mergeEvaluationsMonotonically };

export const EVALUATIONS_COLLECTION = 'evaluations';
export const LOCAL_STORAGE_KEY = 'hostels_eval_local_cache';
export const CAMPUS_LIGHT_INDEX_DOC_ID = 'GLOBAL_CAMPUS_LIGHT_INDEX';
export const CAMPUS_LIGHT_INDEX_SCHEMA_VERSION = 3;
export const MEDIA_DOC_PREFIX = 'MEDIA_';
export const ALL_TICKET_STATUSES: MaintenanceTicketStatus[] = [
  'open',
  'in_progress',
  'pending_evaluation',
  'reopened',
  'verified_closed',
];

const POSTGREST_PAGE_SIZE = 1000;

// ----------------------------------------------------------------------------
// In-Memory Caches & On-Demand Media Vault LRU (Prevents OOM on Old Devices)
// ----------------------------------------------------------------------------
const MAX_LRU_MEDIA_CACHE_ENTRIES = 24;
const mediaVaultLruCache = new Map<string, FacilityMediaVaultDoc>();
let memoryEvalCache: Record<string, FixtureEvaluation> | null = null;

export function getMediaVaultFromLru(fixtureId: string): FacilityMediaVaultDoc | undefined {
  if (!fixtureId) return undefined;
  const existing = mediaVaultLruCache.get(fixtureId);
  if (!existing) return undefined;
  mediaVaultLruCache.delete(fixtureId);
  mediaVaultLruCache.set(fixtureId, existing);
  return existing;
}

export function putMediaVaultInLru(fixtureId: string, vault: FacilityMediaVaultDoc): void {
  if (!fixtureId || !vault) return;
  const prev = mediaVaultLruCache.get(fixtureId);
  const merged: FacilityMediaVaultDoc = {
    ...(prev || {}),
    ...vault,
    id: `${MEDIA_DOC_PREFIX}${fixtureId}`,
    fixtureId,
    buildingId: 'MEDIA_VAULT',
    photoBase64: vault.photoBase64 || prev?.photoBase64,
    media: vault.media && vault.media.length > 0 ? vault.media : prev?.media,
    closurePhotoBase64: vault.closurePhotoBase64 || prev?.closurePhotoBase64,
    maximoAttachmentBase64: vault.maximoAttachmentBase64 || prev?.maximoAttachmentBase64,
    maximoAttachmentName: vault.maximoAttachmentName || prev?.maximoAttachmentName,
    maximoAttachmentType: vault.maximoAttachmentType || prev?.maximoAttachmentType,
    lastRejectionPhotoBase64: vault.lastRejectionPhotoBase64 || prev?.lastRejectionPhotoBase64,
    historyMediaById: {
      ...(prev?.historyMediaById || {}),
      ...(vault.historyMediaById || {}),
    },
    updatedAt: vault.updatedAt || prev?.updatedAt || new Date().toISOString(),
  };

  if (mediaVaultLruCache.has(fixtureId)) {
    mediaVaultLruCache.delete(fixtureId);
  }
  mediaVaultLruCache.set(fixtureId, merged);

  while (mediaVaultLruCache.size > MAX_LRU_MEDIA_CACHE_ENTRIES) {
    const oldestKey = mediaVaultLruCache.keys().next().value;
    if (oldestKey) {
      mediaVaultLruCache.delete(oldestKey);
    } else {
      break;
    }
  }
}

function isBase64DataUri(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.length > 64 &&
    (val.startsWith('data:') || val.length > 500)
  );
}

/**
 * Extracts any embedded Base64 media from an evaluation object into a dedicated FacilityMediaVaultDoc.
 * Returns null if the object contains no embedded Base64 blobs.
 */
export function extractMediaVaultFromEvaluation(raw: any): FacilityMediaVaultDoc | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return null;

  let hasAnyBase64 = false;
  const vault: FacilityMediaVaultDoc = {
    id: `${MEDIA_DOC_PREFIX}${raw.id}`,
    fixtureId: raw.id,
    buildingId: 'MEDIA_VAULT',
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };

  if (isBase64DataUri(raw.photoBase64)) {
    vault.photoBase64 = raw.photoBase64;
    hasAnyBase64 = true;
  }

  if (Array.isArray(raw.media)) {
    const validMedia = raw.media.filter(
      (m: any) => m && typeof m === 'object' && isBase64DataUri(m.url)
    );
    if (validMedia.length > 0) {
      vault.media = validMedia;
      if (!vault.photoBase64) {
        const firstImg = validMedia.find((m: any) => m.type === 'image');
        if (firstImg) vault.photoBase64 = firstImg.url;
      }
      hasAnyBase64 = true;
    }
  }

  const t = raw.maintenanceTicket;
  if (t && typeof t === 'object') {
    if (isBase64DataUri(t.closurePhotoBase64)) {
      vault.closurePhotoBase64 = t.closurePhotoBase64;
      hasAnyBase64 = true;
    }
    if (isBase64DataUri(t.maximoAttachmentBase64)) {
      vault.maximoAttachmentBase64 = t.maximoAttachmentBase64;
      vault.maximoAttachmentName = t.maximoAttachmentName;
      vault.maximoAttachmentType = t.maximoAttachmentType;
      hasAnyBase64 = true;
    }
    if (isBase64DataUri(t.lastRejectionPhotoBase64)) {
      vault.lastRejectionPhotoBase64 = t.lastRejectionPhotoBase64;
      hasAnyBase64 = true;
    }
  }

  if (Array.isArray(raw.history)) {
    const historyMediaById: Record<string, FacilityMediaItem[]> = {};
    for (const h of raw.history) {
      if (h && typeof h === 'object' && typeof h.id === 'string' && Array.isArray(h.media)) {
        const validEventMedia = h.media.filter(
          (m: any) => m && typeof m === 'object' && isBase64DataUri(m.url)
        );
        if (validEventMedia.length > 0) {
          historyMediaById[h.id] = validEventMedia;
          hasAnyBase64 = true;
        }
      }
    }
    if (Object.keys(historyMediaById).length > 0) {
      vault.historyMediaById = historyMediaById;
    }
  }

  return hasAnyBase64 ? vault : null;
}

/**
 * Strips all heavy Base64 blobs from an evaluation record while preserving lightweight
 * metadata flags (`hasPhoto`, `mediaCount`, `mediaMeta`, `hasClosurePhoto`, `hasMaximoAttachment`, etc.)
 * so devices never run out of RAM or localStorage quota.
 */
export function stripHeavyMediaFromEvaluation(data: any): FixtureEvaluation {
  if (!data || typeof data !== 'object') return data;

  const extracted = extractMediaVaultFromEvaluation(data);
  if (extracted && data.id) {
    putMediaVaultInLru(data.id, extracted);
  }

  const copy: any = { ...data };
  if ('secretCode' in copy) {
    delete copy.secretCode;
  }

  if (typeof copy.historyJson === 'string') {
    if (!Array.isArray(copy.history)) {
      try {
        const parsedHist = JSON.parse(copy.historyJson);
        if (Array.isArray(parsedHist)) copy.history = parsedHist;
      } catch {}
    }
    delete copy.historyJson;
  }

  if (typeof copy.mediaMetaJson === 'string') {
    if (!Array.isArray(copy.mediaMeta)) {
      try {
        const parsedMeta = JSON.parse(copy.mediaMetaJson);
        if (Array.isArray(parsedMeta)) copy.mediaMeta = parsedMeta;
      } catch {}
    }
    delete copy.mediaMetaJson;
  }

  const rawMedia: FacilityMediaItem[] = Array.isArray(copy.media) ? copy.media : [];
  const existingMeta: FacilityMediaMeta[] = Array.isArray(copy.mediaMeta) ? copy.mediaMeta : [];

  const mediaMeta: FacilityMediaMeta[] =
    existingMeta.length > 0
      ? existingMeta
      : rawMedia.map((m) => ({
          id: m.id || `m_${Date.now()}`,
          type: m.type || 'image',
          name: m.name,
          capturedAt: m.capturedAt || copy.updatedAt || new Date().toISOString(),
          capturedBy: m.capturedBy || copy.inspectorName,
        }));

  const hasPhoto = Boolean(
    copy.hasPhoto ||
      isBase64DataUri(copy.photoBase64) ||
      rawMedia.length > 0 ||
      mediaMeta.length > 0 ||
      (typeof copy.mediaCount === 'number' && copy.mediaCount > 0)
  );

  const mediaCount =
    mediaMeta.length > 0
      ? mediaMeta.length
      : typeof copy.mediaCount === 'number' && copy.mediaCount > 0
      ? copy.mediaCount
      : hasPhoto
      ? 1
      : 0;

  copy.hasPhoto = hasPhoto;
  copy.mediaCount = mediaCount;
  if (mediaMeta.length > 0) {
    copy.mediaMeta = mediaMeta;
  }
  delete copy.photoBase64;
  delete copy.media;

  if (copy.maintenanceTicket && typeof copy.maintenanceTicket === 'object') {
    const ticketCopy: MaintenanceTicketInfo = { ...copy.maintenanceTicket };
    ticketCopy.hasClosurePhoto = Boolean(
      ticketCopy.hasClosurePhoto || isBase64DataUri(ticketCopy.closurePhotoBase64)
    );
    ticketCopy.hasMaximoAttachment = Boolean(
      ticketCopy.hasMaximoAttachment || isBase64DataUri(ticketCopy.maximoAttachmentBase64)
    );
    ticketCopy.hasRejectionPhoto = Boolean(
      ticketCopy.hasRejectionPhoto || isBase64DataUri(ticketCopy.lastRejectionPhotoBase64)
    );
    delete ticketCopy.closurePhotoBase64;
    delete ticketCopy.maximoAttachmentBase64;
    delete ticketCopy.lastRejectionPhotoBase64;
    copy.maintenanceTicket = ticketCopy;
  }

  if (Array.isArray(copy.history)) {
    copy.history = copy.history.slice(0, 25).map((ev: any) => {
      if (!ev || typeof ev !== 'object') return ev;
      const evCopy = { ...ev };
      const evRawMedia: FacilityMediaItem[] = Array.isArray(evCopy.media) ? evCopy.media : [];
      const evExistingMeta: FacilityMediaMeta[] = Array.isArray(evCopy.mediaMeta)
        ? evCopy.mediaMeta
        : [];
      const evMeta: FacilityMediaMeta[] =
        evExistingMeta.length > 0
          ? evExistingMeta
          : evRawMedia.map((m) => ({
              id: m.id || `hm_${Date.now()}`,
              type: m.type || 'image',
              name: m.name,
              capturedAt: m.capturedAt || evCopy.timestamp || new Date().toISOString(),
              capturedBy: m.capturedBy || evCopy.actorName,
            }));
      evCopy.hasMedia = Boolean(
        evCopy.hasMedia || evRawMedia.length > 0 || evMeta.length > 0
      );
      if (evMeta.length > 0) {
        evCopy.mediaMeta = evMeta;
      }
      delete evCopy.media;
      delete evCopy.maximoAttachmentUrl;
      return evCopy;
    });
  }

  return copy as FixtureEvaluation;
}

export interface CloudSaveResult {
  success: boolean;
  cloudSynced: boolean;
  cloudError?: string;
  code?: string;
}

export interface CloudConnectionTestResult {
  canRead: boolean;
  canWrite: boolean;
  remoteDocsCount: number;
  readError?: string;
  writeError?: string;
  code?: string;
  latencyMs: number;
}

export interface HandshakeResult {
  success: boolean;
  timestamp: string;
  collectionName: string;
  error?: string;
  code?: string;
}

export interface SyncBatchResult {
  total: number;
  synced: number;
  failed: number;
  firstError?: string;
}

// ----------------------------------------------------------------------------
// Local Storage Cache Helpers (In-Memory Memoized + Quota-Safe Stripped Records)
// ----------------------------------------------------------------------------
export function getLocalCache(): Record<string, FixtureEvaluation> {
  if (memoryEvalCache) {
    return { ...memoryEvalCache };
  }
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      memoryEvalCache = {};
      return {};
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      memoryEvalCache = {};
      return {};
    }

    const sanitized: Record<string, FixtureEvaluation> = {};
    let needsRewrite = false;

    for (const [key, val] of Object.entries(parsed)) {
      if (
        key &&
        key !== 'undefined' &&
        key !== 'null' &&
        !key.startsWith(MEDIA_DOC_PREFIX) &&
        !key.startsWith(CAMPUS_LIGHT_INDEX_DOC_ID) &&
        val &&
        typeof val === 'object' &&
        typeof (val as any).buildingId === 'string' &&
        (val as any).buildingId !== 'MEDIA_VAULT' &&
        (val as any).buildingId !== 'CAMPUS_GLOBAL' &&
        typeof (val as any).id === 'string'
      ) {
        const rawObj = val as any;
        if (
          rawObj.photoBase64 ||
          (Array.isArray(rawObj.media) && rawObj.media.length > 0) ||
          rawObj.maintenanceTicket?.closurePhotoBase64 ||
          rawObj.maintenanceTicket?.maximoAttachmentBase64 ||
          rawObj.maintenanceTicket?.lastRejectionPhotoBase64 ||
          'secretCode' in rawObj
        ) {
          needsRewrite = true;
        }
        sanitized[key] = stripHeavyMediaFromEvaluation(rawObj);
      } else {
        needsRewrite = true;
      }
    }

    memoryEvalCache = sanitized;
    if (needsRewrite) {
      persistCacheToLocalStorage(sanitized);
    }

    return { ...sanitized };
  } catch {
    memoryEvalCache = {};
    return {};
  }
}

export function getAllCachedEvaluations(): FixtureEvaluation[] {
  return Object.values(getLocalCache()).map((e) => sanitizeEvaluationRecord(e));
}

export function getLocalCacheCount(): number {
  return Object.keys(getLocalCache()).length;
}

export function sanitizeEvaluationRecord(data: any): FixtureEvaluation {
  return stripHeavyMediaFromEvaluation(data);
}

function persistCacheToLocalStorage(
  cache: Record<string, FixtureEvaluation>,
  priorityBuildingId?: string
): void {
  const snapshot = buildQuotaSafeLocalCacheSnapshot(cache, 3_200_000, priorityBuildingId);
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    const fallbackSnapshot = buildQuotaSafeLocalCacheSnapshot(cache, 1_500_000, priorityBuildingId);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(fallbackSnapshot));
    } catch (err) {
      console.warn('LocalStorage quota persist failed:', err);
    }
  }
}

export function saveToLocalCache(evaluation: FixtureEvaluation): void {
  if (
    !evaluation ||
    !evaluation.id ||
    !evaluation.buildingId ||
    evaluation.id.startsWith(MEDIA_DOC_PREFIX) ||
    evaluation.id.startsWith(CAMPUS_LIGHT_INDEX_DOC_ID) ||
    evaluation.buildingId === 'MEDIA_VAULT' ||
    evaluation.buildingId === 'CAMPUS_GLOBAL'
  ) {
    return;
  }
  try {
    const cache = getLocalCache();
    const slim = stripHeavyMediaFromEvaluation(evaluation);
    cache[slim.id] = pickNewerEvaluation(cache[slim.id], slim);
    memoryEvalCache = cache;
    persistCacheToLocalStorage(cache, slim.buildingId);
  } catch (err) {
    console.warn('LocalStorage save failed:', err);
  }
}

export function saveBatchToLocalCache(
  evaluations: FixtureEvaluation[],
  deletedIds: string[] = []
): void {
  try {
    const cache = getLocalCache();
    let changed = false;

    for (const delId of deletedIds) {
      if (delId && cache[delId]) {
        delete cache[delId];
        changed = true;
      }
    }

    for (const evaluation of evaluations) {
      if (
        !evaluation ||
        !evaluation.id ||
        !evaluation.buildingId ||
        evaluation.id.startsWith(MEDIA_DOC_PREFIX) ||
        evaluation.id.startsWith(CAMPUS_LIGHT_INDEX_DOC_ID) ||
        evaluation.buildingId === 'MEDIA_VAULT' ||
        evaluation.buildingId === 'CAMPUS_GLOBAL'
      ) {
        continue;
      }
      if (evaluation.isDeleted) {
        if (cache[evaluation.id]) {
          delete cache[evaluation.id];
          changed = true;
        }
        continue;
      }
      const incoming = stripHeavyMediaFromEvaluation(evaluation);
      cache[evaluation.id] = pickNewerEvaluation(cache[evaluation.id], incoming);
      changed = true;
    }

    if (changed) {
      memoryEvalCache = cache;
      persistCacheToLocalStorage(cache);
    }
  } catch (err) {
    console.warn('LocalStorage batch save failed:', err);
  }
}

export function removeFromLocalCache(id: string): void {
  if (!id) return;
  try {
    const cache = getLocalCache();
    if (cache[id]) {
      delete cache[id];
      memoryEvalCache = cache;
      persistCacheToLocalStorage(cache);
    }
  } catch (err) {
    console.warn('LocalStorage remove failed:', err);
  }
}

export function stripUndefinedValues<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'number') {
    return (Number.isFinite(obj) ? obj : 0) as unknown as T;
  }
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) {
    return obj
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedValues(item)) as unknown as T;
  }
  const clean: any = {};
  for (const [key, val] of Object.entries(obj as Record<string, any>)) {
    if (key && key.trim().length > 0 && val !== undefined) {
      clean[key] = stripUndefinedValues(val);
    }
  }
  return clean;
}

export function guardEvaluationDocumentPayload(
  rawPayload: Record<string, any>
): Record<string, any> {
  return stripUndefinedValues({ ...rawPayload });
}

export { sanitizeSafeHttpUrl, sanitizeCsvCell };

export const PUBLIC_EVALUATION_COLUMNS =
  'id, building_id, wing_id, floor, category_code, fixture_type_code, fixture_name_ar, fixture_name_en, fixture_index, status, defects, rating, has_photo, media_count, ticket_status, updated_at, is_deleted';

function appendFacilityHistoryEvent(
  existingHistory: FacilityHistoryEvent[] | undefined,
  newEvent: FacilityHistoryEvent
): FacilityHistoryEvent[] {
  const list = [newEvent, ...(existingHistory || [])].slice(0, 25);
  return list.map((ev) => {
    const copy = { ...ev };
    const rawMedia: FacilityMediaItem[] = Array.isArray(copy.media) ? copy.media : [];
    const existingMeta: FacilityMediaMeta[] = Array.isArray(copy.mediaMeta) ? copy.mediaMeta : [];
    const meta: FacilityMediaMeta[] =
      existingMeta.length > 0
        ? existingMeta
        : rawMedia.map((m) => ({
            id: m.id,
            type: m.type,
            name: m.name,
            capturedAt: m.capturedAt,
            capturedBy: m.capturedBy,
          }));
    copy.hasMedia = Boolean(copy.hasMedia || rawMedia.length > 0 || meta.length > 0);
    if (meta.length > 0) {
      copy.mediaMeta = meta;
    }
    delete copy.media;
    delete copy.maximoAttachmentUrl;
    return copy;
  });
}

// ----------------------------------------------------------------------------
// Supabase On-Demand Media Vault Read / Write Helpers
// ----------------------------------------------------------------------------
async function saveMediaVaultRowsToSupabase(
  fixtureId: string,
  vault: FacilityMediaVaultDoc,
  nowIso: string,
  replaceMediaList: boolean = false
): Promise<void> {
  const rows = vaultToMediaRows(fixtureId, vault, nowIso);
  if (rows.length === 0) return;

  // Validate single file size limit for responsive Postgres transmission
  for (const r of rows) {
    if (r.data_url && r.data_url.length > MAX_SINGLE_FILE_BASE64_BYTES + 131072) {
      const sizeMb = (r.data_url.length / (1024 * 1024)).toFixed(2);
      throw new Error(
        `عفواً، المرفق «${r.file_name || r.slot_key}» بحجم (${sizeMb} MB) يتجاوز السعة القصوى المسموحة للملف الواحد.`
      );
    }
  }

  if (replaceMediaList) {
    const { error: delErr } = await supabase
      .from('facility_media')
      .delete()
      .eq('fixture_id', fixtureId)
      .eq('slot_type', 'media');
    if (delErr) {
      console.warn(`[Supabase] Failed clearing replaced media slots for ${fixtureId}:`, delErr);
    }
  }

  const { error } = await supabase
    .from('facility_media')
    .upsert(rows, { onConflict: 'fixture_id,slot_key' });
  if (error) {
    throw error;
  }
}

export async function fetchFacilityMediaOnDemand(
  fixtureId: string
): Promise<FacilityMediaVaultDoc | null> {
  if (!fixtureId) return null;

  const callerRole = getActiveCallerRole();
  if (callerRole === 'public') {
    return null;
  }

  const cached = getMediaVaultFromLru(fixtureId);
  if (
    cached &&
    (cached.photoBase64 ||
      (cached.media && cached.media.length > 0) ||
      cached.closurePhotoBase64 ||
      cached.maximoAttachmentBase64 ||
      cached.lastRejectionPhotoBase64 ||
      (cached.historyMediaById && Object.keys(cached.historyMediaById).length > 0))
  ) {
    return cached;
  }

  return runWithNetworkProgress(
    {
      direction: 'download',
      titleAr: 'جاري تحميل المرفق / الصورة عند الطلب...',
      detailAr: `المرفق: ${fixtureId}`,
      estimatedDurationMs: 900,
    },
    async (updateProgress) => {
      try {
        updateProgress(35, `جاري جلب وسائط المرفق (${fixtureId}) من Supabase...`);
        const { data, error } = await supabase
          .from('facility_media')
          .select('*')
          .eq('fixture_id', fixtureId);

        if (error) {
          console.warn(`[Supabase] Media fetch failed for ${fixtureId}:`, error);
          return cached || null;
        }

        const vault = mediaRowsToVault(fixtureId, (data || []) as FacilityMediaRow[]);
        if (vault) {
          putMediaVaultInLru(fixtureId, vault);
        }
        updateProgress(95, 'اكتمل تحميل المرفق');
        return vault || cached || null;
      } catch (err) {
        console.warn(`[Supabase] On-demand media fetch failed for ${fixtureId}:`, err);
        return cached || null;
      }
    }
  );
}

/**
 * Batch-loads media vaults for all requested fixture IDs without truncation.
 * Reuses LRU cache where already available and fetches remaining IDs in chunks
 * from `public.facility_media` with live progress callbacks for full photo reports.
 */
export async function fetchFacilityMediaBatch(
  fixtureIds: string[],
  onProgress?: (loadedCount: number, totalCount: number) => void,
  cancelSignal?: { cancelled: boolean }
): Promise<Record<string, FacilityMediaVaultDoc>> {
  const result: Record<string, FacilityMediaVaultDoc> = {};
  const callerRole = getActiveCallerRole();
  const uniqueIds = Array.from(new Set(fixtureIds.filter(Boolean)));
  const totalCount = uniqueIds.length;

  if (totalCount === 0 || callerRole === 'public') {
    onProgress?.(totalCount, totalCount);
    return result;
  }

  const missingIds: string[] = [];
  let loadedCount = 0;

  for (const id of uniqueIds) {
    const cached = getMediaVaultFromLru(id);
    if (
      cached &&
      (cached.photoBase64 ||
        (cached.media && cached.media.length > 0) ||
        cached.closurePhotoBase64 ||
        cached.maximoAttachmentBase64 ||
        cached.lastRejectionPhotoBase64 ||
        (cached.historyMediaById && Object.keys(cached.historyMediaById).length > 0))
    ) {
      result[id] = cached;
      loadedCount += 1;
    } else {
      missingIds.push(id);
    }
  }

  onProgress?.(loadedCount, totalCount);

  const CHUNK_SIZE = 15;
  for (let i = 0; i < missingIds.length; i += CHUNK_SIZE) {
    if (cancelSignal?.cancelled) break;
    const chunk = missingIds.slice(i, i + CHUNK_SIZE);
    try {
      const { data, error } = await supabase
        .from('facility_media')
        .select('*')
        .in('fixture_id', chunk);

      if (cancelSignal?.cancelled) break;
      if (!error && Array.isArray(data)) {
        const grouped = new Map<string, FacilityMediaRow[]>();
        for (const row of data as FacilityMediaRow[]) {
          if (!grouped.has(row.fixture_id)) {
            grouped.set(row.fixture_id, []);
          }
          grouped.get(row.fixture_id)!.push(row);
        }

        for (const id of chunk) {
          const rows = grouped.get(id) || [];
          const vault = mediaRowsToVault(id, rows);
          if (vault) {
            result[id] = vault;
            putMediaVaultInLru(id, vault);
          }
        }
      }
    } catch (err) {
      console.warn('[Supabase] Batch media chunk fetch error:', err);
    }
    loadedCount += chunk.length;
    onProgress?.(Math.min(loadedCount, totalCount), totalCount);
  }

  return result;
}

// ----------------------------------------------------------------------------
// 1. Save or Update Single Fixture Evaluation (Protected by RLS Secret Header)
// ----------------------------------------------------------------------------
export async function saveEvaluation(
  evaluation: FixtureEvaluation,
  historyOverride?: Partial<FacilityHistoryEvent>
): Promise<CloudSaveResult> {
  if (!isCallerAuthenticated()) {
    console.warn(
      '[HostelsEval] Write blocked: Public and read-only KPI viewer users have zero write access.'
    );
    return {
      success: false,
      cloudSynced: false,
      cloudError:
        'عفواً، لا تملك تصريح كتابة. يجب تسجيل الدخول كـ رائد مبنى أو صيانة أو مشرف لحفظ التحديثات.',
      code: 'permission-denied',
    };
  }

  const callerRole = getActiveCallerRole();
  const leaderAuth = checkActiveLeaderAuth();
  if (
    callerRole === 'leader' &&
    leaderAuth &&
    !checkIsAdminUnlocked() &&
    evaluation.buildingId.toUpperCase() !== leaderAuth.buildingId.toUpperCase()
  ) {
    console.warn(
      `[HostelsEval] Cross-building write blocked: leader of ${leaderAuth.buildingId} tried writing ${evaluation.buildingId}`
    );
    return {
      success: false,
      cloudSynced: false,
      cloudError: `غير مصرح: صلاحيتك كرائد مبنى محصورة في مبنى ${leaderAuth.buildingId} فقط.`,
      code: 'permission-denied',
    };
  }

  const nowIso = new Date().toISOString();
  const prevEval = getLocalCache()[evaluation.id];

  let mediaList: FacilityMediaItem[] = evaluation.media ? [...evaluation.media] : [];
  if (evaluation.photoBase64 && mediaList.length === 0) {
    mediaList = [
      {
        id: `img_${Date.now()}`,
        type: 'image',
        url: evaluation.photoBase64,
        capturedAt: nowIso,
        capturedBy: evaluation.inspectorName,
      },
    ];
  }
  const firstImage = mediaList.find((m) => m.type === 'image');
  const primaryPhoto = firstImage ? firstImage.url : evaluation.photoBase64;

  let ticket: MaintenanceTicketInfo | undefined =
    evaluation.maintenanceTicket || prevEval?.maintenanceTicket;
  const resolvedDept = resolveEvaluationDepartment(evaluation);

  if (evaluation.status !== 'operational') {
    if (!ticket || ticket.status === 'verified_closed') {
      ticket = {
        status: 'open',
        department: resolvedDept,
      };
    } else {
      ticket = {
        ...ticket,
        department: resolvedDept,
      };
    }
  } else if (!historyOverride && ticket && ticket.status !== 'pending_evaluation') {
    ticket = {
      ...ticket,
      department: ticket.department || resolvedDept,
      status: 'verified_closed',
      verifiedAt: nowIso,
      verifiedBy: evaluation.inspectorName || 'رائد المبنى',
    };
  }

  if (ticket && prevEval?.maintenanceTicket) {
    ticket = {
      ...ticket,
      hasClosurePhoto: Boolean(
        ticket.closurePhotoBase64 ||
          ticket.hasClosurePhoto ||
          prevEval.maintenanceTicket.hasClosurePhoto
      ),
      hasMaximoAttachment: Boolean(
        ticket.maximoAttachmentBase64 ||
          ticket.hasMaximoAttachment ||
          prevEval.maintenanceTicket.hasMaximoAttachment
      ),
      hasRejectionPhoto: Boolean(
        ticket.lastRejectionPhotoBase64 ||
          ticket.hasRejectionPhoto ||
          prevEval.maintenanceTicket.hasRejectionPhoto
      ),
    };
  }

  const rawHistoryMedia =
    historyOverride?.media !== undefined ? historyOverride.media : mediaList.slice(0, 3);
  const newHistoryEvent: FacilityHistoryEvent = {
    id: `hist_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    timestamp: nowIso,
    action: historyOverride?.action || 'inspection',
    actorName: historyOverride?.actorName || evaluation.inspectorName || 'فاحص ميداني',
    actorRole: historyOverride?.actorRole || 'leader',
    status: evaluation.status,
    defects: evaluation.defects || [],
    notes: historyOverride?.notes !== undefined ? historyOverride.notes : evaluation.notes,
    media: rawHistoryMedia,
    hasMedia: rawHistoryMedia.length > 0,
    mediaMeta:
      rawHistoryMedia.length > 0
        ? rawHistoryMedia.map((m) => ({
            id: m.id,
            type: m.type,
            name: m.name,
            capturedAt: m.capturedAt,
            capturedBy: m.capturedBy,
          }))
        : undefined,
    maximoNumber: historyOverride?.maximoNumber || ticket?.maximoNumber,
    maximoUrl: historyOverride?.maximoUrl || ticket?.maximoUrl,
    maximoAttachmentUrl: historyOverride?.maximoAttachmentUrl,
    maximoAttachmentName: historyOverride?.maximoAttachmentName || ticket?.maximoAttachmentName,
    evaluationRating: historyOverride?.evaluationRating,
  };

  const unstrippedEvaluation: FixtureEvaluation = {
    ...evaluation,
    photoBase64: primaryPhoto,
    hasPhoto: Boolean(
      primaryPhoto ||
        mediaList.length > 0 ||
        evaluation.hasPhoto ||
        prevEval?.hasPhoto ||
        (evaluation.mediaCount && evaluation.mediaCount > 0) ||
        (prevEval?.mediaCount && prevEval.mediaCount > 0)
    ),
    media: mediaList.length > 0 ? mediaList : undefined,
    mediaMeta:
      mediaList.length > 0
        ? mediaList.map((m) => ({
            id: m.id,
            type: m.type,
            name: m.name,
            capturedAt: m.capturedAt,
            capturedBy: m.capturedBy,
          }))
        : evaluation.mediaMeta || prevEval?.mediaMeta,
    mediaCount:
      mediaList.length > 0
        ? mediaList.length
        : evaluation.mediaCount ??
          prevEval?.mediaCount ??
          (evaluation.hasPhoto || prevEval?.hasPhoto ? 1 : 0),
    maintenanceTicket: ticket,
    history: [newHistoryEvent, ...(evaluation.history || prevEval?.history || [])].slice(0, 25),
    updatedAt: nowIso,
  };

  const extractedVault = extractMediaVaultFromEvaluation(unstrippedEvaluation);
  if (extractedVault) {
    putMediaVaultInLru(unstrippedEvaluation.id, extractedVault);
  }

  const mergedHistory = appendFacilityHistoryEvent(
    evaluation.history || prevEval?.history,
    newHistoryEvent
  );

  const strippedEvaluation: FixtureEvaluation = stripHeavyMediaFromEvaluation({
    ...unstrippedEvaluation,
    history: mergedHistory,
  });

  saveToLocalCache(strippedEvaluation);

  recordEvaluationHistory({
    id: newHistoryEvent.id,
    fixtureId: strippedEvaluation.id,
    buildingId: strippedEvaluation.buildingId,
    floor: strippedEvaluation.floor,
    wingId: strippedEvaluation.wingId,
    categoryCode: strippedEvaluation.categoryCode,
    fixtureTypeCode: strippedEvaluation.fixtureTypeCode,
    fixtureNameAr:
      strippedEvaluation.fixtureNameAr || resolveFixtureDisplayName(strippedEvaluation).nameAr,
    status: strippedEvaluation.status,
    defects: strippedEvaluation.defects || [],
    notes: newHistoryEvent.notes,
    rating: strippedEvaluation.rating,
    hasPhoto: Boolean(newHistoryEvent.hasMedia || strippedEvaluation.hasPhoto),
    mediaMeta: newHistoryEvent.mediaMeta || strippedEvaluation.mediaMeta,
    maximoNumber: ticket?.maximoNumber,
    ticketStatus: ticket?.status,
    inspectorName: newHistoryEvent.actorName,
    timestamp: nowIso,
    isResolved:
      strippedEvaluation.status === 'operational' || ticket?.status === 'verified_closed',
  });

  return runWithNetworkProgress(
    {
      direction: 'upload',
      titleAr: extractedVault
        ? 'جاري رفع البلاغ والمرفقات إلى Supabase...'
        : 'جاري حفظ تحديثات البلاغ سحابياً...',
      detailAr: `${strippedEvaluation.buildingId} • ${strippedEvaluation.id}`,
      estimatedDurationMs: extractedVault ? 1400 : 600,
    },
    async (updateProgress) => {
      try {
        if (extractedVault) {
          updateProgress(35, 'جاري رفع الصور والمرفقات إلى خادم Supabase...');
          const replaceMediaList = Array.isArray(evaluation.media) && evaluation.media.length > 0;
          await saveMediaVaultRowsToSupabase(
            strippedEvaluation.id,
            extractedVault,
            nowIso,
            replaceMediaList
          );
        }

        updateProgress(75, 'جاري حفظ السجل في قاعدة بيانات PostgreSQL...');
        const dbRow = evaluationToRow(strippedEvaluation);
        if (callerRole === 'maintenance' || callerRole === 'cleaning') {
          const { id: targetEvalId, building_id: _bId, is_deleted: _isDel, ...updateCols } = dbRow;
          const { error } = await supabase
            .from('evaluations')
            .update(updateCols)
            .eq('id', targetEvalId);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('evaluations')
            .upsert(dbRow, { onConflict: 'id' });
          if (error) throw error;
        }

        updateProgress(98, 'اكتمل الحفظ السحابي بنجاح');

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('hostels_cloud_sync_event', {
              detail: { type: 'save_success', id: strippedEvaluation.id },
            })
          );
        }

        return { success: true, cloudSynced: true };
      } catch (err: any) {
        const errorMsg = err?.message || 'Supabase write failed';
        const errorCode = err?.code || 'unknown';
        console.warn(`[HostelsEval Supabase] Write failed (${errorCode}):`, errorMsg);

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('hostels_cloud_sync_event', {
              detail: {
                type: 'save_warning',
                id: strippedEvaluation.id,
                error: errorMsg,
                code: errorCode,
              },
            })
          );
        }

        return {
          success: true,
          cloudSynced: false,
          cloudError: errorMsg,
          code: errorCode,
        };
      }
    }
  );
}

// ----------------------------------------------------------------------------
// 1b. Maintenance & Maximo Ticket Helpers (With Live Row Hydration & Anti-Regression)
// ----------------------------------------------------------------------------
async function hydrateLatestLiveEvaluation(
  evaluation: FixtureEvaluation
): Promise<FixtureEvaluation> {
  if (!evaluation?.id) return evaluation;
  try {
    const { data, error } = await supabase
      .from('evaluations')
      .select('*')
      .eq('id', evaluation.id)
      .maybeSingle();

    if (!error && data) {
      const liveDoc = stripHeavyMediaFromEvaluation(rowToEvaluation(data as EvaluationRow));
      if (liveDoc && liveDoc.id && !liveDoc.isDeleted) {
        return pickNewerEvaluation(evaluation, liveDoc);
      }
    }
  } catch {
    // Offline or transient network error -> keep caller snapshot
  }
  return evaluation;
}

export async function updateMaximoTicketInfo(
  evaluation: FixtureEvaluation,
  params: {
    maximoNumber: string;
    maximoUrl?: string;
    attachmentBase64?: string;
    attachmentName?: string;
    attachmentType?: 'pdf' | 'image';
    actorName: string;
  }
): Promise<CloudSaveResult> {
  const callerRole = getActiveCallerRole();
  if (callerRole !== 'admin' && callerRole !== 'maintenance') {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'غير مصرح: تسجيل أرقام ومرفقات ماكسمو متاح لحساب الصيانة والمشرف العام فقط.',
      code: 'permission-denied',
    };
  }

  const nowIso = new Date().toISOString();
  const latestLive = await hydrateLatestLiveEvaluation(evaluation);
  const prevTicket = latestLive.maintenanceTicket || { status: 'open' };
  const safeUrl =
    params.maximoUrl !== undefined
      ? params.maximoUrl.trim() === ''
        ? undefined
        : sanitizeSafeHttpUrl(params.maximoUrl)
      : prevTicket.maximoUrl;

  const guarded = preventTicketStatusRegression(latestLive, evaluation, 'maximo_registered', {
    actorName: params.actorName,
    maximoNumber: params.maximoNumber.trim(),
    maximoUrl: safeUrl,
    attachmentBase64: params.attachmentBase64,
    attachmentName: params.attachmentName,
    attachmentType: params.attachmentType,
    nowIso,
  });

  return saveEvaluation(guarded, {
    action: 'maximo_registered',
    actorName: params.actorName,
    actorRole: 'maintenance',
    notes: `تم تسجيل رقم بلاغ ماكسمو (${params.maximoNumber.trim()})${
      safeUrl ? ' مع ربط رابط البلاغ في ماكسمو' : ''
    }${params.attachmentName ? ` وإرفاق مستند (${params.attachmentName})` : ''}`,
    maximoNumber: params.maximoNumber.trim(),
    maximoUrl: safeUrl,
    maximoAttachmentUrl: params.attachmentBase64,
    maximoAttachmentName: params.attachmentName,
    media: [],
  });
}

export async function startMaintenanceTicketWork(
  evaluation: FixtureEvaluation,
  params: {
    actorName: string;
    actorRole: 'maintenance' | 'cleaning' | 'admin';
  }
): Promise<CloudSaveResult> {
  const callerRole = getActiveCallerRole();
  if (callerRole !== 'admin' && callerRole !== 'maintenance' && callerRole !== 'cleaning') {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'غير مصرح: هذا الإجراء مخصص لفريق الصيانة أو النظافة والمشرف العام.',
      code: 'permission-denied',
    };
  }

  const nowIso = new Date().toISOString();
  const latestLive = await hydrateLatestLiveEvaluation(evaluation);
  const guarded = preventTicketStatusRegression(latestLive, evaluation, 'start_work', {
    actorName: params.actorName,
    actorRole: params.actorRole,
    nowIso,
  });

  return saveEvaluation(guarded, {
    action: 'maximo_registered',
    actorName: params.actorName,
    actorRole: params.actorRole === 'cleaning' ? 'cleaning' : 'maintenance',
    notes: 'تم استلام البلاغ والبدء في المعالجة الميدانية (قيد العمل)',
    media: [],
  });
}

export async function closeMaintenanceTicket(
  evaluation: FixtureEvaluation,
  params: {
    maximoNumber?: string;
    maximoUrl?: string;
    attachmentBase64?: string;
    attachmentName?: string;
    attachmentType?: 'pdf' | 'image';
    closureNotes: string;
    closurePhotoBase64?: string;
    actorName: string;
  }
): Promise<CloudSaveResult> {
  const callerRole = getActiveCallerRole();
  if (callerRole !== 'admin' && callerRole !== 'maintenance' && callerRole !== 'cleaning') {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'غير مصرح: إغلاق البلاغات مخصص لفريق الصيانة أو النظافة والمشرف العام.',
      code: 'permission-denied',
    };
  }

  if (callerRole !== 'admin') {
    const isClnTicket = isCleaningOrPestTicket(evaluation);
    if (
      (callerRole === 'cleaning' && !isClnTicket) ||
      (callerRole === 'maintenance' && isClnTicket)
    ) {
      return {
        success: false,
        cloudSynced: false,
        cloudError: 'غير مصرح: هذا البلاغ يتبع مسار خدمة مختلف عن صلاحية حسابك.',
        code: 'permission-denied',
      };
    }
  }

  // Enforce Admin Feature Flag: Require Post-Maintenance Photo on Ticket Closure when enabled
  let requireClosurePhoto = true;
  try {
    const rawFlags = localStorage.getItem('hostels_admin_feature_flags');
    if (rawFlags) {
      const parsedFlags = JSON.parse(rawFlags);
      if (typeof parsedFlags?.requireMaintenanceClosurePhoto === 'boolean') {
        requireClosurePhoto = parsedFlags.requireMaintenanceClosurePhoto;
      }
    }
  } catch {}
  if (requireClosurePhoto && !params.closurePhotoBase64) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'يلزم إرفاق صورة بعد الإصلاح لإغلاق البلاغ.',
      code: 'failed-precondition',
    };
  }

  const nowIso = new Date().toISOString();
  const baseEvaluation = await hydrateLatestLiveEvaluation(evaluation);
  const prevTicket = baseEvaluation.maintenanceTicket || { status: 'open' };
  const finalMaximoNumber = params.maximoNumber?.trim() || prevTicket.maximoNumber;
  const finalMaximoUrl =
    params.maximoUrl !== undefined && params.maximoUrl.trim()
      ? sanitizeSafeHttpUrl(params.maximoUrl) ?? prevTicket.maximoUrl
      : prevTicket.maximoUrl;

  const nextTicket: MaintenanceTicketInfo = {
    ...prevTicket,
    status: 'pending_evaluation',
    maximoNumber: finalMaximoNumber,
    maximoUrl: finalMaximoUrl,
    maximoAttachmentBase64: params.attachmentBase64 ?? prevTicket.maximoAttachmentBase64,
    maximoAttachmentName: params.attachmentName ?? prevTicket.maximoAttachmentName,
    maximoAttachmentType: params.attachmentType ?? prevTicket.maximoAttachmentType,
    closedAt: nowIso,
    closedBy: params.actorName,
    closureNotes: params.closureNotes.trim() || 'تم إتمام أعمال الصيانة وإغلاق البلاغ',
    closurePhotoBase64: params.closurePhotoBase64,
  };

  const closureMedia: FacilityMediaItem[] = params.closurePhotoBase64
    ? [
        {
          id: `clos_${Date.now()}`,
          type: 'image',
          url: params.closurePhotoBase64,
          name: 'صورة بعد الإصلاح',
          capturedAt: nowIso,
          capturedBy: params.actorName,
        },
      ]
    : [];

  return saveEvaluation(
    {
      ...baseEvaluation,
      maintenanceTicket: nextTicket,
    },
    {
      action: 'maintenance_closed',
      actorName: params.actorName,
      actorRole: 'maintenance',
      notes: `إغلاق البلاغ من الصيانة (بانتظار تقييم رائد المبنى): ${nextTicket.closureNotes}`,
      maximoNumber: finalMaximoNumber,
      maximoUrl: finalMaximoUrl,
      maximoAttachmentUrl: params.attachmentBase64 ?? prevTicket.maximoAttachmentBase64,
      maximoAttachmentName: params.attachmentName ?? prevTicket.maximoAttachmentName,
      media: closureMedia,
    }
  );
}

export async function evaluateClosedTicket(
  evaluation: FixtureEvaluation,
  params: {
    isFixed: boolean;
    rating: number;
    feedback?: string;
    photoBase64?: string;
    leaderName: string;
    ksuEvaluationConfirmed?: boolean;
  }
): Promise<CloudSaveResult> {
  const callerRole = getActiveCallerRole();
  if (callerRole !== 'admin' && callerRole !== 'leader') {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'غير مصرح: اعتماد أو رفض إغلاق البلاغات مخصص لرائد المبنى أو المشرف العام فقط.',
      code: 'permission-denied',
    };
  }

  const nowIso = new Date().toISOString();
  const baseEvaluation = await hydrateLatestLiveEvaluation(evaluation);
  const prevTicket = baseEvaluation.maintenanceTicket || { status: 'pending_evaluation' };

  const evalMedia: FacilityMediaItem[] = params.photoBase64
    ? [
        {
          id: `eval_${Date.now()}`,
          type: 'image',
          url: params.photoBase64,
          name: params.isFixed ? 'توثيق قبول الإصلاح' : 'توثيق رفض الإغلاق الصوري',
          capturedAt: nowIso,
          capturedBy: params.leaderName,
        },
      ]
    : [];

  if (params.isFixed) {
    const confirmedKsu = !!params.ksuEvaluationConfirmed;
    const nextTicket: MaintenanceTicketInfo = {
      ...prevTicket,
      status: 'verified_closed',
      verifiedAt: nowIso,
      verifiedBy: params.leaderName,
      serviceRating: params.rating,
      serviceFeedback: params.feedback?.trim() || 'تم التحقق ميدانياً وتأكيد جودة الإصلاح',
      ksuEvaluationConfirmed: confirmedKsu,
      ksuEvaluationConfirmedAt: confirmedKsu ? nowIso : undefined,
    };

    return saveEvaluation(
      {
        ...baseEvaluation,
        status: 'operational',
        defects: [],
        rating: 5,
        notes: params.feedback?.trim() || 'تم الإصلاح واعتماد الإغلاق من رائد المبنى',
        photoBase64: params.photoBase64 || baseEvaluation.photoBase64,
        maintenanceTicket: nextTicket,
      },
      {
        action: 'leader_verified',
        actorName: params.leaderName,
        actorRole: 'leader',
        notes: `اعتماد إغلاق البلاغ وتقييم الخدمة (${params.rating}/5)${
          confirmedKsu ? ' • تم تأكيد رفع التقييم في نماذج الجامعة (مكتمل)' : ''
        }: ${params.feedback?.trim() || 'تم التأكد من الإصلاح'}`,
        evaluationRating: params.rating,
        maximoNumber: prevTicket.maximoNumber,
        maximoUrl: prevTicket.maximoUrl,
        media: evalMedia,
      }
    );
  } else {
    const nextTicket: MaintenanceTicketInfo = {
      ...prevTicket,
      status: 'reopened',
      reopenedAt: nowIso,
      reopenedCount: (prevTicket.reopenedCount || 0) + 1,
      lastRejectionReason:
        params.feedback?.trim() || 'لم يتم الإصلاح فعلياً (رفض إغلاق صوري من رائد المبنى)',
      lastRejectionPhotoBase64: params.photoBase64,
      serviceRating: params.rating,
      serviceFeedback: params.feedback?.trim(),
    };

    return saveEvaluation(
      {
        ...baseEvaluation,
        status:
          baseEvaluation.status === 'operational' ? 'needs_maintenance' : baseEvaluation.status,
        photoBase64: params.photoBase64 || baseEvaluation.photoBase64,
        maintenanceTicket: nextTicket,
      },
      {
        action: 'leader_rejected_reopened',
        actorName: params.leaderName,
        actorRole: 'leader',
        notes: `رفض الإغلاق وإعادة فتح البلاغ (${params.rating}/5): ${nextTicket.lastRejectionReason}`,
        evaluationRating: params.rating,
        maximoNumber: prevTicket.maximoNumber,
        media: evalMedia,
      }
    );
  }
}

export async function appendFacilityChatMessage(
  evaluation: FixtureEvaluation,
  params: {
    message: string;
    actorName: string;
    actorRole: 'leader' | 'maintenance' | 'cleaning' | 'admin';
    photoBase64?: string;
  }
): Promise<CloudSaveResult> {
  const nowIso = new Date().toISOString();
  const chatMedia: FacilityMediaItem[] = params.photoBase64
    ? [
        {
          id: `chat_${Date.now()}`,
          type: 'image',
          url: params.photoBase64,
          name: 'مرفق محادثة المرفق',
          capturedAt: nowIso,
          capturedBy: params.actorName,
        },
      ]
    : [];

  const latestLive = await hydrateLatestLiveEvaluation(evaluation);
  const guarded = preventTicketStatusRegression(latestLive, evaluation, 'chat_message', {
    actorName: params.actorName,
    actorRole: params.actorRole,
    nowIso,
  });

  return saveEvaluation(guarded, {
    action: 'chat_message',
    actorName: params.actorName,
    actorRole: params.actorRole,
    notes: params.message.trim(),
    media: chatMedia,
  });
}

// ----------------------------------------------------------------------------
// 2. Real-time Subscription to a Specific Building's Evaluations (Supabase Realtime)
// ----------------------------------------------------------------------------
function canReadFullBuildingEvaluations(targetId: string): boolean {
  const role = getActiveCallerRole();
  if (role === 'admin' || role === 'viewer' || role === 'maintenance' || role === 'cleaning') {
    return true;
  }
  if (role === 'leader') {
    const leaderAuth = checkActiveLeaderAuth();
    return Boolean(leaderAuth?.buildingId && leaderAuth.buildingId.toUpperCase() === targetId);
  }
  return false;
}

async function fetchBuildingRowsPaginated(targetId: string): Promise<FixtureEvaluation[]> {
  const useFullAuth = canReadFullBuildingEvaluations(targetId);
  const client = useFullAuth ? supabase : publicAnonSupabase;
  const cols = useFullAuth ? '*' : PUBLIC_EVALUATION_COLUMNS;

  const firstRes = await client
    .from('evaluations')
    .select(cols, { count: 'exact' })
    .eq('building_id', targetId)
    .eq('is_deleted', false)
    .order('id', { ascending: true })
    .range(0, POSTGREST_PAGE_SIZE - 1);

  if (firstRes.error) throw firstRes.error;

  const allRows: EvaluationRow[] = [...(((firstRes.data || []) as unknown) as EvaluationRow[])];
  const totalCount = firstRes.count ?? allRows.length;

  if (totalCount > POSTGREST_PAGE_SIZE) {
    const pageOffsets: number[] = [];
    for (let offset = POSTGREST_PAGE_SIZE; offset < totalCount; offset += POSTGREST_PAGE_SIZE) {
      pageOffsets.push(offset);
    }
    const pageResults = await Promise.all(
      pageOffsets.map((offset) =>
        client
          .from('evaluations')
          .select(cols)
          .eq('building_id', targetId)
          .eq('is_deleted', false)
          .order('id', { ascending: true })
          .range(offset, offset + POSTGREST_PAGE_SIZE - 1)
      )
    );
    for (const r of pageResults) {
      if (r.data) allRows.push(...((r.data as unknown) as EvaluationRow[]));
    }
  }

  return allRows.map(rowToEvaluation);
}

export function subscribeToBuildingEvaluations(
  buildingId: string,
  onUpdate: (evaluations: FixtureEvaluation[]) => void
): () => void {
  if (!buildingId) return () => {};
  const targetId = buildingId.toUpperCase();
  let isActive = true;

  const emitForBuilding = () => {
    if (!isActive) return;
    const cachedForBld = Object.values(getLocalCache()).filter(
      (item) => item?.buildingId && item.buildingId.toUpperCase() === targetId && !item.isDeleted
    );
    onUpdate(cachedForBld);
  };

  // Emit local cache immediately
  emitForBuilding();

  // Fetch authoritative rows from Supabase Postgres (scoped by role)
  fetchBuildingRowsPaginated(targetId)
    .then((remoteList) => {
      if (!isActive) return;
      saveBatchToLocalCache(remoteList);
      const localForBld = Object.values(getLocalCache()).filter(
        (item) => item?.buildingId && item.buildingId.toUpperCase() === targetId && !item.isDeleted
      );
      onUpdate(mergeEvaluationsMonotonically(localForBld, remoteList));
    })
    .catch((err) => {
      console.warn('[Supabase] Building fetch warning, using local cache:', err);
    });

  // Listen to live Postgres changes only if caller has authenticated RLS SELECT access to this building
  if (!canReadFullBuildingEvaluations(targetId)) {
    return () => {
      isActive = false;
    };
  }

  const channel = supabase
    .channel(`building_evals_${targetId}_${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'evaluations',
        filter: `building_id=eq.${targetId}`,
      },
      (payload) => {
        if (!isActive) return;
        if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as any)?.id;
          if (oldId) removeFromLocalCache(oldId);
        } else if (payload.new) {
          const ev = rowToEvaluation(payload.new as EvaluationRow);
          if (ev.isDeleted) {
            removeFromLocalCache(ev.id);
          } else {
            saveToLocalCache(ev);
          }
        }
        emitForBuilding();
      }
    )
    .subscribe();

  return () => {
    isActive = false;
    supabase.removeChannel(channel);
  };
}

// ----------------------------------------------------------------------------
// 3. Authoritative Live Tickets Overlay & Campus Evaluation Sync
// ----------------------------------------------------------------------------
export async function fetchLiveTicketsOverlay(): Promise<FixtureEvaluation[]> {
  const role = getActiveCallerRole();
  if (role === 'public') return [];

  const leaderAuth = role === 'leader' ? checkActiveLeaderAuth() : null;
  let query = supabase
    .from('evaluations')
    .select('*', { count: 'exact' })
    .eq('is_deleted', false)
    .not('ticket_status', 'is', null);

  if (leaderAuth?.buildingId) {
    query = query.eq('building_id', leaderAuth.buildingId.toUpperCase());
  }

  const firstRes = await query
    .order('updated_at', { ascending: false })
    .range(0, POSTGREST_PAGE_SIZE - 1);

  if (firstRes.error) throw firstRes.error;

  const allRows: EvaluationRow[] = [...(((firstRes.data || []) as unknown) as EvaluationRow[])];
  const totalCount = firstRes.count ?? allRows.length;

  if (totalCount > POSTGREST_PAGE_SIZE) {
    const pageOffsets: number[] = [];
    for (let offset = POSTGREST_PAGE_SIZE; offset < totalCount; offset += POSTGREST_PAGE_SIZE) {
      pageOffsets.push(offset);
    }
    const pageResults = await Promise.all(
      pageOffsets.map((offset) => {
        let pageQ = supabase
          .from('evaluations')
          .select('*')
          .eq('is_deleted', false)
          .not('ticket_status', 'is', null);
        if (leaderAuth?.buildingId) {
          pageQ = pageQ.eq('building_id', leaderAuth.buildingId.toUpperCase());
        }
        return pageQ
          .order('updated_at', { ascending: false })
          .range(offset, offset + POSTGREST_PAGE_SIZE - 1);
      })
    );
    for (const r of pageResults) {
      if (r.data) allRows.push(...((r.data as unknown) as EvaluationRow[]));
    }
  }

  return allRows.map(rowToEvaluation);
}

export function subscribeToAllTickets(
  onUpdate: (tickets: FixtureEvaluation[]) => void
): () => void {
  const role = getActiveCallerRole();
  if (role === 'public') return () => {};

  const leaderAuth = role === 'leader' ? checkActiveLeaderAuth() : null;
  const scopedBuilding = leaderAuth?.buildingId?.toUpperCase();
  let isActive = true;

  fetchLiveTicketsOverlay()
    .then((tickets) => {
      if (!isActive) return;
      saveBatchToLocalCache(tickets);
      onUpdate(tickets);
    })
    .catch((err) => {
      console.warn('[Supabase] Initial live tickets fetch warning:', err);
    });

  const channel = supabase
    .channel(`all_tickets_stream_${Date.now()}`)
    .on(
      'postgres_changes',
      scopedBuilding
        ? {
            event: '*',
            schema: 'public',
            table: 'evaluations',
            filter: `building_id=eq.${scopedBuilding}`,
          }
        : {
            event: '*',
            schema: 'public',
            table: 'evaluations',
          },
      (payload) => {
        if (!isActive || !payload.new) return;
        const row = payload.new as EvaluationRow;
        if (!row.maintenance_ticket && !row.ticket_status) return;
        const ev = rowToEvaluation(row);
        if (ev.isDeleted) {
          removeFromLocalCache(ev.id);
        } else {
          saveToLocalCache(ev);
          onUpdate([ev]);
        }
      }
    )
    .subscribe();

  return () => {
    isActive = false;
    supabase.removeChannel(channel);
  };
}

async function fetchCampusSummaryPaginated(): Promise<FixtureEvaluation[]> {
  const firstRes = await publicAnonSupabase
    .from('evaluations')
    .select(PUBLIC_EVALUATION_COLUMNS, { count: 'exact' })
    .eq('is_deleted', false)
    .order('id', { ascending: true })
    .range(0, POSTGREST_PAGE_SIZE - 1);

  if (firstRes.error) throw firstRes.error;
  const allRows: EvaluationRow[] = [...(((firstRes.data || []) as unknown) as EvaluationRow[])];
  const totalCount = firstRes.count ?? allRows.length;

  if (totalCount > POSTGREST_PAGE_SIZE) {
    const pageOffsets: number[] = [];
    for (let offset = POSTGREST_PAGE_SIZE; offset < totalCount; offset += POSTGREST_PAGE_SIZE) {
      pageOffsets.push(offset);
    }
    const pageResults = await Promise.all(
      pageOffsets.map((offset) =>
        publicAnonSupabase
          .from('evaluations')
          .select(PUBLIC_EVALUATION_COLUMNS)
          .eq('is_deleted', false)
          .order('id', { ascending: true })
          .range(offset, offset + POSTGREST_PAGE_SIZE - 1)
      )
    );
    for (const r of pageResults) {
      if (r.error) throw r.error;
      if (r.data) allRows.push(...(r.data as EvaluationRow[]));
    }
  }
  return allRows.map(rowToEvaluation);
}

export async function fetchAllEvaluations(): Promise<FixtureEvaluation[]> {
  return runWithNetworkProgress(
    {
      direction: 'download',
      titleAr: 'جاري مزامنة البلاغات من Supabase...',
      detailAr: 'مزامنة مباشرة مع PostgreSQL',
      estimatedDurationMs: 750,
    },
    async (updateProgress) => {
      try {
        updateProgress(20, 'جاري قراءة السجلات من قاعدة بيانات PostgreSQL...');
        const role = getActiveCallerRole();
        const leaderAuth = role === 'leader' ? checkActiveLeaderAuth() : null;

        let remoteList: FixtureEvaluation[] = [];

        if (role === 'public') {
          remoteList = await fetchCampusSummaryPaginated();
        } else if (role === 'leader' && leaderAuth?.buildingId) {
          const [summaryList, ownBuildingList] = await Promise.all([
            fetchCampusSummaryPaginated(),
            fetchBuildingRowsPaginated(leaderAuth.buildingId.toUpperCase()),
          ]);
          remoteList = mergeEvaluationsMonotonically(summaryList, ownBuildingList);
        } else {
          const firstRes = await supabase
            .from('evaluations')
            .select('*', { count: 'exact' })
            .eq('is_deleted', false)
            .order('id', { ascending: true })
            .range(0, POSTGREST_PAGE_SIZE - 1);

          if (firstRes.error) throw firstRes.error;

          const allRows: EvaluationRow[] = [...(((firstRes.data || []) as unknown) as EvaluationRow[])];
          const totalCount = firstRes.count ?? allRows.length;

          if (totalCount > POSTGREST_PAGE_SIZE) {
            updateProgress(50, `جاري استكمال تحميل (${totalCount}) سجل مرفق...`);
            const pageOffsets: number[] = [];
            for (let offset = POSTGREST_PAGE_SIZE; offset < totalCount; offset += POSTGREST_PAGE_SIZE) {
              pageOffsets.push(offset);
            }
            const pageResults = await Promise.all(
              pageOffsets.map((offset) =>
                supabase
                  .from('evaluations')
                  .select('*')
                  .eq('is_deleted', false)
                  .order('id', { ascending: true })
                  .range(offset, offset + POSTGREST_PAGE_SIZE - 1)
              )
            );
            for (const r of pageResults) {
              if (r.error) throw r.error;
              if (r.data) allRows.push(...(r.data as EvaluationRow[]));
            }
          }
          remoteList = allRows.map(rowToEvaluation);
        }

        updateProgress(82, 'جاري تحديث الذاكرة المحلية ودمج البلاغات...');

        saveBatchToLocalCache(remoteList);

        const localItems = Object.values(getLocalCache()).filter(
          (item) => item && !item.isDeleted
        );
        const merged = mergeEvaluationsMonotonically(localItems, remoteList);

        updateProgress(98, 'اكتملت مزامنة بيانات البلاغات بنجاح');
        return merged;
      } catch (err) {
        console.warn('[Supabase] Fetch all evaluations failed, returning local cache:', err);
        return Object.values(getLocalCache()).filter((item) => !item?.isDeleted);
      }
    }
  );
}

// ----------------------------------------------------------------------------
// 4. Batch Sync / Push All Local Evaluations to Supabase (Retains legacy export name)
// ----------------------------------------------------------------------------
export async function syncAllEvaluationsToFirestore(
  evaluations: FixtureEvaluation[]
): Promise<SyncBatchResult> {
  const itemsToSync =
    evaluations && evaluations.length > 0 ? evaluations : getAllCachedEvaluations();

  if (!isCallerAuthenticated()) {
    return {
      total: itemsToSync.length,
      synced: 0,
      failed: itemsToSync.length,
      firstError: 'permission-denied: يلزم تسجيل الدخول كمشرف أو مفوض للمزامنة السحابية.',
    };
  }

  return runWithNetworkProgress(
    {
      direction: 'upload',
      titleAr: 'جاري مزامنة كافة السجلات إلى خادم Supabase...',
      detailAr: `إجمالي السجلات: ${itemsToSync.length}`,
      estimatedDurationMs: Math.max(1200, itemsToSync.length * 15),
    },
    async (updateProgress) => {
      const callerRole = getActiveCallerRole();
      const leaderAuth = callerRole === 'leader' ? checkActiveLeaderAuth() : null;
      const validItems = itemsToSync.filter(
        (item) =>
          item &&
          item.id &&
          item.buildingId &&
          !item.id.startsWith(MEDIA_DOC_PREFIX) &&
          !item.id.startsWith(CAMPUS_LIGHT_INDEX_DOC_ID) &&
          item.buildingId !== 'MEDIA_VAULT' &&
          item.buildingId !== 'CAMPUS_GLOBAL' &&
          (callerRole !== 'leader' ||
            !leaderAuth?.buildingId ||
            item.buildingId.toUpperCase() === leaderAuth.buildingId.toUpperCase())
      );

      let synced = 0;
      let failed = 0;
      let firstError: string | undefined;
      const nowIso = new Date().toISOString();

      const CHUNK_SIZE = 100;
      for (let i = 0; i < validItems.length; i += CHUNK_SIZE) {
        const chunk = validItems.slice(i, i + CHUNK_SIZE);
        const pct = Math.min(88, Math.round(((i + chunk.length) / Math.max(1, validItems.length)) * 85));
        updateProgress(pct, `جاري رفع الدفعة (${i + chunk.length} / ${validItems.length})...`);

        const evalRows: Omit<EvaluationRow, 'ticket_status'>[] = [];
        const mediaRows: FacilityMediaRow[] = [];

        for (const item of chunk) {
          const extracted = extractMediaVaultFromEvaluation(item);
          if (extracted) {
            mediaRows.push(...vaultToMediaRows(item.id, extracted, nowIso));
          }
          const stripped = stripHeavyMediaFromEvaluation(item);
          evalRows.push(
            evaluationToRow({
              ...stripped,
              updatedAt: stripped.updatedAt || nowIso,
            })
          );
        }

        try {
          if (mediaRows.length > 0) {
            const { error: mErr } = await supabase
              .from('facility_media')
              .upsert(mediaRows, { onConflict: 'fixture_id,slot_key' });
            if (mErr && !firstError) {
              firstError = `${mErr.code || 'MEDIA_ERR'}: ${mErr.message}`;
            }
          }

          if (callerRole === 'maintenance' || callerRole === 'cleaning') {
            for (const row of evalRows) {
              const { id: targetId, building_id: _b, is_deleted: _d, ...updCols } = row;
              const { error: uErr } = await supabase
                .from('evaluations')
                .update(updCols)
                .eq('id', targetId);
              if (uErr) {
                failed++;
                if (!firstError) firstError = `${uErr.code || 'DB_ERR'}: ${uErr.message}`;
              } else {
                synced++;
              }
            }
          } else {
            const { error: eErr } = await supabase
              .from('evaluations')
              .upsert(evalRows, { onConflict: 'id' });

            if (eErr) {
              failed += chunk.length;
              if (!firstError) firstError = `${eErr.code || 'DB_ERR'}: ${eErr.message}`;
            } else {
              synced += chunk.length;
            }
          }
        } catch (err: any) {
          failed += chunk.length;
          if (!firstError) firstError = err?.message || 'Batch upsert failed';
        }
      }

      if (checkIsAdminUnlocked()) {
        try {
          updateProgress(94, 'جاري مزامنة هيكل المباني والتخصيصات...');
          await pushLocalSystemConfigsToCloud();
        } catch (cfgErr) {
          console.warn('[HostelsEval] System config sync warning:', cfgErr);
        }
      }

      return {
        total: validItems.length,
        synced,
        failed,
        firstError,
      };
    }
  );
}

// ----------------------------------------------------------------------------
// 5. Verify Cloud Write Permissions via Server JWT Session
// ----------------------------------------------------------------------------
export async function initializeCloudSecretDocument(): Promise<{
  success: boolean;
  error?: string;
  code?: string;
}> {
  if (!checkIsAdminUnlocked()) {
    return {
      success: false,
      error: 'غير مصرح: يجب تسجيل الدخول كمشرف للتحقق من جلسة الكتابة السحابية.',
    };
  }

  try {
    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData?.user || userData.user.app_metadata?.app_role !== 'admin') {
      return { success: false, error: userErr?.message || 'جلسة المشرف غير صالحة على الخادم' };
    }

    const { error } = await supabase.from('system_config').upsert(
      {
        key: 'connection_probe',
        value: {
          probeType: 'rls_rbac_verify',
          probedAt: new Date().toISOString(),
          url: SUPABASE_URL,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) {
      return { success: false, error: error.message, code: error.code };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message, code: err?.code };
  }
}

// ----------------------------------------------------------------------------
// 6. Server-Side JWT & Edge Function Handshake Check
// ----------------------------------------------------------------------------
export async function performHiddenVaultHandshake(
  _secretKey: string = '',
  hiddenCollectionName: string = 'system_config'
): Promise<HandshakeResult> {
  const timestamp = new Date().toISOString();
  try {
    const health = await invokeAuthEdgeFunction({ action: 'health' });
    if (!health.data.success) {
      return {
        success: false,
        timestamp,
        collectionName: hiddenCollectionName,
        error: health.data.error || 'Edge auth health check failed',
      };
    }

    if (!checkIsAdminUnlocked()) {
      return {
        success: false,
        timestamp,
        collectionName: hiddenCollectionName,
        error: 'غير مصرح: يلزم تسجيل الدخول كمشرف',
      };
    }

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || userData?.user?.app_metadata?.app_role !== 'admin') {
      return {
        success: false,
        timestamp,
        collectionName: hiddenCollectionName,
        error: userErr?.message || 'JWT role check failed',
      };
    }

    return {
      success: true,
      timestamp,
      collectionName: hiddenCollectionName,
    };
  } catch (err: any) {
    return {
      success: false,
      timestamp,
      collectionName: hiddenCollectionName,
      error: err?.message || 'Handshake failed',
      code: err?.code,
    };
  }
}

// ----------------------------------------------------------------------------
// 7. Test Supabase Cloud Connectivity (Probe Public Read & JWT Write)
// ----------------------------------------------------------------------------
export async function testFirebaseCloudConnection(): Promise<CloudConnectionTestResult> {
  const startTime = Date.now();
  let canRead = false;
  let canWrite = false;
  let remoteDocsCount = 0;
  let readError: string | undefined;
  let writeError: string | undefined;
  let code: string | undefined;

  // 1. Test Public Safe-Column Read
  try {
    const { count, error } = await publicAnonSupabase
      .from('evaluations')
      .select('id', { count: 'exact', head: true })
      .eq('is_deleted', false);
    if (error) throw error;
    canRead = true;
    remoteDocsCount = count || 0;
  } catch (err: any) {
    canRead = false;
    readError = err?.message || 'Failed to read from Supabase';
    code = err?.code;
  }

  // 2. Test Authorized Admin Write Probe via Signed JWT
  try {
    if (!checkIsAdminUnlocked()) {
      throw new Error('Admin JWT session required for write probe');
    }
    const { error } = await supabase.from('system_config').upsert(
      {
        key: 'connection_probe',
        value: {
          probeType: 'admin_health_check',
          probedAt: new Date().toISOString(),
          client: 'HostelsEval-Supabase-JWT-Probe',
          url: SUPABASE_URL,
        },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
    if (error) throw error;
    canWrite = true;
  } catch (err: any) {
    canWrite = false;
    writeError = err?.message || 'Failed to write probe to Supabase';
    code = err?.code || code;
  }

  const latencyMs = Date.now() - startTime;

  return {
    canRead,
    canWrite,
    remoteDocsCount,
    readError,
    writeError,
    code,
    latencyMs,
  };
}

// ============================================================================
// 8. Inspection Timeline & Defect Follow-up History
// ============================================================================
export const TIMELINE_STORAGE_KEY = 'hostels_inspection_timeline';

export function getBuildingTimeline(buildingId?: string): EvaluationHistoryEntry[] {
  try {
    const raw = localStorage.getItem(TIMELINE_STORAGE_KEY);
    const localEntries: EvaluationHistoryEntry[] = raw ? JSON.parse(raw) : [];
    const safeLocal = Array.isArray(localEntries) ? localEntries : [];

    let timelineHadBase64 = false;
    const strippedLocal = safeLocal.map((entry) => {
      if (!entry || typeof entry !== 'object') return entry;
      if (entry.photoBase64 || (Array.isArray(entry.media) && entry.media.length > 0)) {
        timelineHadBase64 = true;
        const copy = { ...entry };
        copy.hasPhoto = true;
        delete copy.photoBase64;
        delete copy.media;
        return copy;
      }
      return entry;
    });
    if (timelineHadBase64) {
      try {
        localStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(strippedLocal));
      } catch {}
    }

    const allEvals = getAllCachedEvaluations();
    const cloudHistoryEntries: EvaluationHistoryEntry[] = [];

    for (const ev of allEvals) {
      if (buildingId && ev.buildingId.toUpperCase() !== buildingId.toUpperCase()) {
        continue;
      }
      if (Array.isArray(ev.history) && ev.history.length > 0) {
        for (const h of ev.history) {
          cloudHistoryEntries.push({
            id: h.id,
            fixtureId: ev.id,
            buildingId: ev.buildingId,
            floor: ev.floor,
            wingId: ev.wingId,
            categoryCode: ev.categoryCode,
            fixtureTypeCode: ev.fixtureTypeCode,
            fixtureNameAr: ev.fixtureNameAr || resolveFixtureDisplayName(ev).nameAr,
            status: h.status,
            defects: h.defects || [],
            notes: h.notes,
            rating: h.evaluationRating || ev.rating,
            hasPhoto: Boolean(h.hasMedia || ev.hasPhoto),
            mediaMeta: h.mediaMeta || ev.mediaMeta,
            maximoNumber: h.maximoNumber || ev.maintenanceTicket?.maximoNumber,
            ticketStatus: ev.maintenanceTicket?.status,
            inspectorName: h.actorName,
            timestamp: h.timestamp,
            isResolved:
              h.action === 'leader_verified' ||
              h.status === 'operational' ||
              ev.maintenanceTicket?.status === 'verified_closed',
            resolvedBy:
              h.action === 'leader_verified' || h.action === 'maintenance_closed'
                ? h.actorName
                : ev.maintenanceTicket?.closedBy,
            resolutionNotes: ev.maintenanceTicket?.closureNotes,
            resolvedAt: ev.maintenanceTicket?.closedAt,
          });
        }
      }
    }

    const filteredLocal = buildingId
      ? strippedLocal.filter((e) => e.buildingId.toUpperCase() === buildingId.toUpperCase())
      : strippedLocal;

    const mergedMap = new Map<string, EvaluationHistoryEntry>();
    for (const item of filteredLocal) {
      if (item && item.id) mergedMap.set(item.id, item);
    }
    for (const item of cloudHistoryEntries) {
      if (item && item.id) mergedMap.set(item.id, item);
    }

    return Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  } catch (err) {
    console.warn('[SupabaseService] Failed to load timeline:', err);
    return [];
  }
}

export function recordEvaluationHistory(entry: EvaluationHistoryEntry): void {
  try {
    const slimEntry: EvaluationHistoryEntry = {
      ...entry,
      hasPhoto: Boolean(
        entry.hasPhoto || entry.photoBase64 || (entry.media && entry.media.length > 0)
      ),
    };
    delete slimEntry.photoBase64;
    delete slimEntry.media;

    const current = getBuildingTimeline();
    const updated = [slimEntry, ...current].slice(0, 300);
    localStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(updated));

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hostels_timeline_updated', {
          detail: { entry: slimEntry, buildingId: slimEntry.buildingId },
        })
      );
    }
  } catch (err) {
    console.warn('[SupabaseService] Failed to record timeline entry:', err);
  }
}

export function resolveTimelineIssue(
  historyId: string,
  resolutionNotes: string,
  resolvedBy: string
): void {
  const role = getActiveCallerRole();
  if (role === 'public' || role === 'viewer') {
    console.warn('[HostelsEval] resolveTimelineIssue blocked for read-only/public user.');
    return;
  }
  const leaderAuth = checkActiveLeaderAuth();
  const nowIso = new Date().toISOString();

  try {
    const current = getBuildingTimeline();
    let targetFixtureId: string | undefined;
    let targetBuildingId: string | undefined;

    const updated = current.map((item) => {
      if (item.id === historyId) {
        if (
          role === 'leader' &&
          leaderAuth &&
          !checkIsAdminUnlocked() &&
          item.buildingId.toUpperCase() !== leaderAuth.buildingId.toUpperCase()
        ) {
          return item;
        }
        targetFixtureId = item.fixtureId;
        targetBuildingId = item.buildingId;
        return {
          ...item,
          isResolved: true,
          resolutionNotes,
          resolvedBy,
          resolvedAt: nowIso,
        };
      }
      return item;
    });
    localStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(updated));

    const allCache = getLocalCache();
    let targetEval = targetFixtureId ? allCache[targetFixtureId] : undefined;
    if (!targetEval) {
      targetEval = Object.values(allCache).find(
        (ev) => Array.isArray(ev?.history) && ev.history.some((h) => h.id === historyId)
      );
    }

    if (
      targetEval &&
      !(
        role === 'leader' &&
        leaderAuth &&
        !checkIsAdminUnlocked() &&
        targetEval.buildingId.toUpperCase() !== leaderAuth.buildingId.toUpperCase()
      )
    ) {
      const updatedTicket: MaintenanceTicketInfo | undefined = targetEval.maintenanceTicket
        ? {
            ...targetEval.maintenanceTicket,
            status: 'verified_closed',
            closedAt: targetEval.maintenanceTicket.closedAt || nowIso,
            closedBy: targetEval.maintenanceTicket.closedBy || resolvedBy,
            closureNotes: resolutionNotes || targetEval.maintenanceTicket.closureNotes,
            verifiedAt: nowIso,
            verifiedBy: resolvedBy,
          }
        : undefined;

      saveEvaluation(
        {
          ...targetEval,
          status: 'operational',
          defects: [],
          rating: 5,
          notes: resolutionNotes || targetEval.notes,
          maintenanceTicket: updatedTicket,
        },
        {
          action: 'leader_verified',
          actorName: resolvedBy,
          actorRole:
            role === 'admin'
              ? 'admin'
              : role === 'cleaning'
              ? 'cleaning'
              : role === 'maintenance'
              ? 'maintenance'
              : 'leader',
          notes: `تم توثيق إتمام الإصلاح: ${resolutionNotes}`,
          media: [],
        }
      ).catch((err) => {
        console.warn('[SupabaseService] Cloud timeline resolution sync warning:', err);
      });
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hostels_timeline_updated', {
          detail: {
            historyId,
            fixtureId: targetFixtureId,
            buildingId: targetBuildingId,
            isResolved: true,
          },
        })
      );
    }
  } catch (err) {
    console.warn('[SupabaseService] Failed to resolve timeline issue:', err);
  }
}

// ============================================================================
// 9. Reset Building Evaluations (Per-Building Reset)
// ============================================================================
export async function resetBuildingEvaluations(
  buildingId: string
): Promise<{ success: boolean; clearedCount: number; error?: string }> {
  const bId = buildingId.toUpperCase();
  const cache = getLocalCache();
  let localClearedCount = 0;
  const remaining: Record<string, FixtureEvaluation> = {};

  for (const [id, evalItem] of Object.entries(cache)) {
    if (evalItem.buildingId && evalItem.buildingId.toUpperCase() === bId) {
      localClearedCount += 1;
      mediaVaultLruCache.delete(id);
    } else {
      remaining[id] = evalItem;
    }
  }

  try {
    memoryEvalCache = remaining;
    persistCacheToLocalStorage(remaining);
  } catch (err) {
    console.warn('Failed to update local cache during reset:', err);
  }

  try {
    const timeline = getBuildingTimeline();
    const remainingTimeline = timeline.filter((t) => t.buildingId.toUpperCase() !== bId);
    localStorage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(remainingTimeline));
  } catch (err) {
    console.warn('Failed to clear timeline during reset:', err);
  }

  let remoteClearedCount = 0;

  if (checkIsAdminUnlocked()) {
    const nowIso = new Date().toISOString();

    try {
      const { data: deletedRows, error } = await supabase
        .from('evaluations')
        .update({
          is_deleted: true,
          status: 'operational',
          defects: [],
          rating: 5,
          has_photo: false,
          media_count: 0,
          updated_at: nowIso,
        })
        .eq('building_id', bId)
        .eq('is_deleted', false)
        .select('id');

      if (!error && Array.isArray(deletedRows)) {
        remoteClearedCount = deletedRows.length;
      }

      await supabase
        .from('facility_media')
        .delete()
        .like('fixture_id', `${bId}-%`);
    } catch (err) {
      console.warn(`[Supabase] Building reset cloud warning for ${bId}:`, err);
    }
  }

  const finalClearedCount = Math.max(localClearedCount, remoteClearedCount);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('hostels_building_reset', {
        detail: { buildingId: bId, clearedCount: finalClearedCount },
      })
    );
  }

  return { success: true, clearedCount: finalClearedCount };
}

// ============================================================================
// 10. Data Export (JSON & CSV per Building or All)
// ============================================================================
export function exportBuildingDataAsJSON(buildingId?: string): string {
  const allEvaluations = getAllCachedEvaluations();
  const filteredEvals = buildingId
    ? allEvaluations.filter((e) => e.buildingId.toUpperCase() === buildingId.toUpperCase())
    : allEvaluations;

  const timeline = getBuildingTimeline(buildingId);

  const exportPayload = {
    exportDate: new Date().toISOString(),
    buildingId: buildingId ? buildingId.toUpperCase() : 'ALL_BUILDINGS',
    totalEvaluations: filteredEvals.length,
    evaluations: filteredEvals,
    timelineHistory: timeline,
  };

  return JSON.stringify(exportPayload, null, 2);
}

export function exportBuildingDataAsCSV(buildingId?: string): string {
  const allEvaluations = getAllCachedEvaluations();
  const filteredEvals = buildingId
    ? allEvaluations.filter((e) => e.buildingId.toUpperCase() === buildingId.toUpperCase())
    : allEvaluations;

  const headers = [
    'معرف المرفق (Fixture ID)',
    'المبنى (Building)',
    'الدور (Floor)',
    'الجناح/البرج (Wing/Tower)',
    'التصنيف (Category)',
    'نوع المرفق (Type)',
    'الحالة (Status)',
    'الأعطال المرصودة (Defects)',
    'الملاحظات (Notes)',
    'اسم الفاحص (Inspector)',
    'تاريخ التقييم (Updated At)',
  ];

  const rows = filteredEvals.map((e) => [
    sanitizeCsvCell(e.id),
    sanitizeCsvCell(e.buildingId),
    sanitizeCsvCell(e.floor),
    sanitizeCsvCell(e.wingId),
    sanitizeCsvCell(e.categoryCode),
    sanitizeCsvCell(e.fixtureTypeCode),
    sanitizeCsvCell(
      e.status === 'operational' ? 'سليم' : e.status === 'needs_maintenance' ? 'يحتاج صيانة' : 'عاطل'
    ),
    sanitizeCsvCell((e.defects || []).join(' - ')),
    sanitizeCsvCell(e.notes || ''),
    sanitizeCsvCell(e.inspectorName || 'غير محدد'),
    sanitizeCsvCell(e.updatedAt),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

// ============================================================================
// 11. Public Campus Map Cloud Settings & Reset (Supabase system_config)
// ============================================================================
export const CAMPUS_MAP_CONFIG_DOC_ID = 'GLOBAL_CAMPUS_MAP_CONFIG';

export async function saveCampusMapToCloud(config: CampusMapConfig): Promise<CloudSaveResult> {
  if (!checkIsAdminUnlocked()) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'Permission denied: Admin role required',
      code: 'permission-denied',
    };
  }

  const nowIso = new Date().toISOString();
  const payloadValue = stripUndefinedValues({
    groundImageUrl: config.groundImageUrl ?? null,
    groundScale: config.groundScale ?? 100,
    groundOffsetX: config.groundOffsetX ?? 0,
    groundOffsetZ: config.groundOffsetZ ?? 0,
    groundRotation: config.groundRotation ?? 0,
    groundOpacity: config.groundOpacity ?? 92,
    buildingPositions: config.buildingPositions || {},
    updatedAt: nowIso,
  });

  try {
    const { error } = await supabase.from('system_config').upsert(
      {
        key: 'campus_map_config',
        value: payloadValue,
        updated_at: nowIso,
      },
      { onConflict: 'key' }
    );
    if (error) throw error;

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hostels_cloud_sync_event', {
          detail: { type: 'campus_map_saved', success: true },
        })
      );
    }

    return { success: true, cloudSynced: true };
  } catch (err: any) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: err?.message || 'Failed to save campus map to Supabase',
      code: err?.code,
    };
  }
}

export async function fetchCampusMapFromCloud(): Promise<CampusMapConfig | null> {
  try {
    const { data, error } = await supabase
      .from('system_config')
      .select('value, updated_at')
      .eq('key', 'campus_map_config')
      .maybeSingle();

    if (error || !data?.value) return null;
    const val = data.value as Record<string, any>;
    if (val && typeof val.buildingPositions === 'object') {
      return {
        groundImageUrl: val.groundImageUrl || undefined,
        groundScale: typeof val.groundScale === 'number' ? val.groundScale : 100,
        groundOffsetX: typeof val.groundOffsetX === 'number' ? val.groundOffsetX : 0,
        groundOffsetZ: typeof val.groundOffsetZ === 'number' ? val.groundOffsetZ : 0,
        groundRotation: typeof val.groundRotation === 'number' ? val.groundRotation : 0,
        groundOpacity: typeof val.groundOpacity === 'number' ? val.groundOpacity : 92,
        buildingPositions: val.buildingPositions || {},
        updatedAt: val.updatedAt || data.updated_at,
      };
    }
    return null;
  } catch (err) {
    console.warn('[Supabase] Failed to fetch campus map:', err);
    return null;
  }
}

export async function resetCampusMapInCloud(): Promise<CloudSaveResult> {
  return saveCampusMapToCloud({
    groundImageUrl: undefined,
    groundScale: 100,
    groundOffsetX: 0,
    groundOffsetZ: 0,
    buildingPositions: {},
  });
}

// ============================================================================
// 12. Global System Cloud Configuration Synchronization (Supabase system_config)
// Drives Building Structures (Floors & Active Suites/Towers per Floor & Overrides),
// Custom Facility Templates, Feature Flags, and Audit Logs in Supabase!
// ============================================================================
export const GLOBAL_SYSTEM_CONFIG_DOC_ID = 'GLOBAL_SYSTEM_CONFIG';

const LOCAL_STRUCTURES_KEY = 'hostels_building_structures';
const LOCAL_STRUCTURES_TS_KEY = 'hostels_building_structures_updated_at';
const LOCAL_FACILITIES_KEY = 'hostels_custom_facilities_config_v3';
const LOCAL_FACILITIES_TS_KEY = 'hostels_custom_facilities_updated_at';
const LOCAL_FLAGS_KEY = 'hostels_admin_feature_flags';
const LOCAL_FLAGS_TS_KEY = 'hostels_feature_flags_updated_at';
export const LOCAL_SITE_MAINTENANCE_KEY = 'hostels_site_maintenance_cache';

export function getCachedSiteMaintenanceConfig(): SiteMaintenanceConfig {
  try {
    const raw = localStorage.getItem(LOCAL_SITE_MAINTENANCE_KEY);
    if (!raw) return DEFAULT_SITE_MAINTENANCE_CONFIG;
    return normalizeSiteMaintenanceConfig(JSON.parse(raw));
  } catch {
    return DEFAULT_SITE_MAINTENANCE_CONFIG;
  }
}

export async function fetchSiteMaintenanceConfig(): Promise<SiteMaintenanceConfig> {
  try {
    const { data, error } = await supabase
      .from('system_config')
      .select('value, updated_at')
      .eq('key', 'site_maintenance')
      .maybeSingle();

    if (error) throw error;

    const normalized = data?.value
      ? normalizeSiteMaintenanceConfig({
          ...(data.value as Record<string, any>),
          updatedAt: data.updated_at || (data.value as any)?.updatedAt,
        })
      : normalizeSiteMaintenanceConfig(DEFAULT_SITE_MAINTENANCE_CONFIG);

    try {
      localStorage.setItem(LOCAL_SITE_MAINTENANCE_KEY, JSON.stringify(normalized));
    } catch {}

    return normalized;
  } catch (err) {
    console.warn('[Supabase] Maintenance gate fetch failed, using cached config:', err);
    return getCachedSiteMaintenanceConfig();
  }
}

export async function saveSiteMaintenanceConfigToCloud(
  config: SiteMaintenanceConfig
): Promise<CloudSaveResult> {
  const nowIso = new Date().toISOString();
  const normalized = normalizeSiteMaintenanceConfig({
    ...config,
    updatedAt: nowIso,
  });
  try {
    localStorage.setItem(LOCAL_SITE_MAINTENANCE_KEY, JSON.stringify(normalized));
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('hostels_site_maintenance_updated', { detail: normalized })
    );
  }
  return upsertSystemConfigKey('site_maintenance', normalized, nowIso);
}

let isGlobalConfigListenerAttached = false;

async function upsertSystemConfigKey(
  key: string,
  value: any,
  updatedAt: string = new Date().toISOString()
): Promise<CloudSaveResult> {
  if (!checkIsAdminUnlocked()) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'Permission denied: Admin JWT required for system_config update',
      code: 'permission-denied',
    };
  }

  try {
    let finalValue = stripUndefinedValues(value);

    // Concurrency-safe per-building merge when updating building_structures
    if (key === 'building_structures' && finalValue && typeof finalValue === 'object') {
      try {
        const { data: existingRow } = await supabase
          .from('system_config')
          .select('value')
          .eq('key', 'building_structures')
          .maybeSingle();

        if (existingRow?.value && typeof existingRow.value === 'object') {
          const cloudMap = existingRow.value as Record<string, BuildingStructure>;
          const merged: Record<string, BuildingStructure> = { ...cloudMap };
          for (const [bId, inc] of Object.entries(
            finalValue as Record<string, BuildingStructure>
          )) {
            const cur = merged[bId];
            const curTs = cur?.updatedAt ? Date.parse(cur.updatedAt) : 0;
            const incTs = inc?.updatedAt ? Date.parse(inc.updatedAt) : 0;
            if (!cur || incTs >= curTs) {
              merged[bId] = inc;
            }
          }
          finalValue = stripUndefinedValues(merged);
        }
      } catch {}
    }

    const { error } = await supabase.from('system_config').upsert(
      {
        key,
        value: finalValue,
        updated_at: updatedAt,
      },
      { onConflict: 'key' }
    );
    if (error) throw error;

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('hostels_cloud_sync_event', {
          detail: { type: 'system_config_saved', success: true, key },
        })
      );
    }

    return { success: true, cloudSynced: true };
  } catch (err: any) {
    console.warn(`[Supabase] Failed saving system_config.${key}:`, err);
    return {
      success: false,
      cloudSynced: false,
      cloudError: err?.message || 'Cloud config save failed',
      code: err?.code,
    };
  }
}

export async function saveBuildingStructuresToCloud(
  structures: Record<string, BuildingStructure>
): Promise<CloudSaveResult> {
  const nowIso = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_STRUCTURES_TS_KEY, nowIso);
  } catch {}
  return upsertSystemConfigKey('building_structures', structures, nowIso);
}

export async function saveCustomFacilitiesToCloud(
  categories: FacilityCategoryConfig[]
): Promise<CloudSaveResult> {
  const nowIso = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_FACILITIES_TS_KEY, nowIso);
  } catch {}
  return upsertSystemConfigKey('custom_facilities', categories, nowIso);
}

export async function saveFeatureFlagsToCloud(
  flags: AdminFeatureFlags
): Promise<CloudSaveResult> {
  const nowIso = new Date().toISOString();
  try {
    localStorage.setItem(LOCAL_FLAGS_TS_KEY, nowIso);
  } catch {}
  return upsertSystemConfigKey('feature_flags', flags, nowIso);
}

const LOCAL_AUDIT_LOGS_STORAGE_KEY = 'hostels_audit_logs';

export async function appendAuditLogToCloud(entry: AuditLogEntry): Promise<CloudSaveResult> {
  if (!isCallerAuthenticated()) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: 'Permission denied: authenticated role required',
      code: 'permission-denied',
    };
  }
  try {
    const { error } = await supabase.from('audit_logs').insert({
      id: entry.id,
      timestamp: entry.timestamp,
      actor_name: entry.actorName,
      actor_role: entry.actorRole,
      building_id: entry.buildingId,
      action: entry.action,
      details: entry.details,
    });
    if (error) throw error;
    return { success: true, cloudSynced: true };
  } catch (err: any) {
    return {
      success: false,
      cloudSynced: false,
      cloudError: err?.message || 'Audit log insert failed',
      code: err?.code,
    };
  }
}

export async function fetchAuditLogsFromCloud(): Promise<AuditLogEntry[]> {
  if (!checkIsAdminUnlocked()) return [];
  try {
    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, timestamp, actor_name, actor_role, building_id, action, details')
      .order('timestamp', { ascending: false })
      .limit(150);
    if (error || !Array.isArray(data)) return [];
    const mapped: AuditLogEntry[] = data.map((row: any) => ({
      id: row.id,
      timestamp: row.timestamp,
      actorName: row.actor_name,
      actorRole: row.actor_role,
      buildingId: row.building_id,
      action: row.action,
      details: row.details,
    }));
    try {
      localStorage.setItem(LOCAL_AUDIT_LOGS_STORAGE_KEY, JSON.stringify(mapped));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('hostels_audit_logs_updated', { detail: mapped }));
      }
    } catch {}
    return mapped;
  } catch {
    return [];
  }
}

export async function saveAuditLogsToCloud(
  logs: AuditLogEntry[]
): Promise<CloudSaveResult> {
  if (!Array.isArray(logs) || logs.length === 0) {
    return { success: true, cloudSynced: true };
  }
  return appendAuditLogToCloud(logs[0]);
}

export async function pushLocalSystemConfigsToCloud(): Promise<void> {
  if (!checkIsAdminUnlocked()) return;

  try {
    const rawStructs = localStorage.getItem(LOCAL_STRUCTURES_KEY);
    if (rawStructs && rawStructs.trim().startsWith('{')) {
      const parsed = JSON.parse(rawStructs);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        await upsertSystemConfigKey(
          'building_structures',
          parsed,
          localStorage.getItem(LOCAL_STRUCTURES_TS_KEY) || new Date().toISOString()
        );
      }
    }
  } catch {}

  try {
    const rawFacs = localStorage.getItem(LOCAL_FACILITIES_KEY);
    if (rawFacs && rawFacs.trim().startsWith('[')) {
      const parsed = JSON.parse(rawFacs);
      if (Array.isArray(parsed) && parsed.length > 0) {
        await upsertSystemConfigKey(
          'custom_facilities',
          parsed,
          localStorage.getItem(LOCAL_FACILITIES_TS_KEY) || new Date().toISOString()
        );
      }
    }
  } catch {}

  try {
    const rawFlags = localStorage.getItem(LOCAL_FLAGS_KEY);
    if (rawFlags && rawFlags.trim().startsWith('{')) {
      const parsed = JSON.parse(rawFlags);
      if (parsed && typeof parsed === 'object') {
        await upsertSystemConfigKey(
          'feature_flags',
          parsed,
          localStorage.getItem(LOCAL_FLAGS_TS_KEY) || new Date().toISOString()
        );
      }
    }
  } catch {}
}

function applyRemoteConfigRow(key: string, value: any, updatedAt?: string): void {
  const isAdminNow = checkIsAdminUnlocked();
  const nowIso = new Date().toISOString();

  if (key === 'building_structures' && value && typeof value === 'object') {
    try {
      const rawLocal = localStorage.getItem(LOCAL_STRUCTURES_KEY);
      const localStructs: Record<string, BuildingStructure> = rawLocal ? JSON.parse(rawLocal) : {};
      const cloudStructs = value as Record<string, BuildingStructure>;
      const mergedStructs: Record<string, BuildingStructure> = { ...localStructs };
      let localChanged = false;
      let localHasNewer = false;

      const allBIds = new Set([
        ...Object.keys(localStructs),
        ...Object.keys(cloudStructs),
      ]);

      for (const bId of allBIds) {
        const lItem = localStructs[bId];
        const cItem = cloudStructs[bId];
        if (cItem && !lItem) {
          mergedStructs[bId] = cItem;
          localChanged = true;
        } else if (lItem && !cItem) {
          mergedStructs[bId] = lItem;
          localHasNewer = true;
        } else if (lItem && cItem) {
          const lTime = lItem.updatedAt ? Date.parse(lItem.updatedAt) : 0;
          const cTime = cItem.updatedAt ? Date.parse(cItem.updatedAt) : 0;
          if (cTime >= lTime) {
            if (JSON.stringify(lItem) !== JSON.stringify(cItem)) {
              mergedStructs[bId] = cItem;
              localChanged = true;
            }
          } else {
            mergedStructs[bId] = lItem;
            localHasNewer = true;
          }
        }
      }

      if (localChanged) {
        localStorage.setItem(LOCAL_STRUCTURES_KEY, JSON.stringify(mergedStructs));
        if (updatedAt) localStorage.setItem(LOCAL_STRUCTURES_TS_KEY, updatedAt);
        window.dispatchEvent(
          new CustomEvent('hostels_structure_updated', {
            detail: { buildingId: 'ALL', fromCloud: true },
          })
        );
      }

      if (localHasNewer && isAdminNow) {
        upsertSystemConfigKey('building_structures', mergedStructs, nowIso).catch(() => {});
      }
    } catch {}
    return;
  }

  if (key === 'custom_facilities' && Array.isArray(value) && value.length > 0) {
    try {
      const localFacsRaw = localStorage.getItem(LOCAL_FACILITIES_KEY);
      const localTs = Date.parse(localStorage.getItem(LOCAL_FACILITIES_TS_KEY) || '') || 0;
      const cloudTs = Date.parse(updatedAt || '') || 0;
      const serialized = JSON.stringify(value);

      if (!localFacsRaw || cloudTs >= localTs) {
        if (localFacsRaw !== serialized) {
          localStorage.setItem(LOCAL_FACILITIES_KEY, serialized);
          if (updatedAt) localStorage.setItem(LOCAL_FACILITIES_TS_KEY, updatedAt);
          window.dispatchEvent(
            new CustomEvent('hostels-facilities-updated', { detail: value })
          );
        }
      } else if (localFacsRaw && localTs > cloudTs && isAdminNow) {
        upsertSystemConfigKey(
          'custom_facilities',
          JSON.parse(localFacsRaw),
          localStorage.getItem(LOCAL_FACILITIES_TS_KEY) || nowIso
        ).catch(() => {});
      }
    } catch {}
    return;
  }

  if (key === 'site_maintenance' && value && typeof value === 'object') {
    try {
      const normalized = normalizeSiteMaintenanceConfig({
        ...(value as Record<string, any>),
        updatedAt: updatedAt || (value as any)?.updatedAt,
      });
      localStorage.setItem(LOCAL_SITE_MAINTENANCE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent('hostels_site_maintenance_updated', { detail: normalized })
      );
    } catch {}
    return;
  }

  if (key === 'feature_flags' && value && typeof value === 'object') {
    try {
      const localFlagsRaw = localStorage.getItem(LOCAL_FLAGS_KEY);
      const localTs = Date.parse(localStorage.getItem(LOCAL_FLAGS_TS_KEY) || '') || 0;
      const cloudTs = Date.parse(updatedAt || '') || 0;
      const serialized = JSON.stringify(value);

      if (!localFlagsRaw || cloudTs >= localTs) {
        if (localFlagsRaw !== serialized) {
          localStorage.setItem(LOCAL_FLAGS_KEY, serialized);
          if (updatedAt) localStorage.setItem(LOCAL_FLAGS_TS_KEY, updatedAt);
          window.dispatchEvent(
            new CustomEvent('hostels_feature_flags_updated', { detail: value })
          );
        }
      } else if (localFlagsRaw && localTs > cloudTs && checkIsAdminUnlocked()) {
        upsertSystemConfigKey(
          'feature_flags',
          JSON.parse(localFlagsRaw),
          localStorage.getItem(LOCAL_FLAGS_TS_KEY) || nowIso
        ).catch(() => {});
      }
    } catch {}
    return;
  }
}

export function subscribeToGlobalSystemConfig(): () => void {
  if (typeof window === 'undefined') return () => {};
  let isActive = true;

  const handleLocalFacilitiesSaved = (e: any) => {
    const categories = e?.detail;
    if (Array.isArray(categories) && categories.length > 0 && checkIsAdminUnlocked()) {
      saveCustomFacilitiesToCloud(categories).catch(() => {});
    }
  };

  if (!isGlobalConfigListenerAttached) {
    window.addEventListener('hostels_facilities_local_save', handleLocalFacilitiesSaved);
    isGlobalConfigListenerAttached = true;
  }

  // Initial load of system_config keys from Supabase
  supabase
    .from('system_config')
    .select('key, value, updated_at')
    .then(({ data, error }) => {
      if (!isActive || error) return;
      if (!data || data.length === 0) {
        if (checkIsAdminUnlocked()) {
          pushLocalSystemConfigsToCloud().catch(() => {});
        }
        return;
      }
      for (const row of data) {
        applyRemoteConfigRow(row.key, row.value, row.updated_at);
      }
    });

  if (checkIsAdminUnlocked()) {
    fetchAuditLogsFromCloud().catch(() => {});
  }

  // Live Realtime updates on system_config
  const channel = supabase
    .channel(`system_config_stream_${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'system_config',
      },
      (payload) => {
        if (!isActive || !payload.new) return;
        const row = payload.new as { key: string; value: any; updated_at?: string };
        applyRemoteConfigRow(row.key, row.value, row.updated_at);
      }
    )
    .subscribe();

  return () => {
    isActive = false;
    supabase.removeChannel(channel);
  };
}
