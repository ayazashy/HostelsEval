// ============================================================================
// Pure Supabase PostgreSQL Row Mapping Utilities
// Zero browser/Supabase runtime dependencies (Node & Browser compatible)
// ============================================================================

import type {
  FacilityHistoryEvent,
  FacilityMediaItem,
  FacilityMediaMeta,
  FacilityMediaVaultDoc,
  FixtureEvaluation,
  FixtureStatus,
  MaintenanceTicketInfo,
  MaintenanceTicketStatus,
} from '../types/hostel.ts';

export interface EvaluationRow {
  id: string;
  building_id: string;
  wing_id: number;
  floor: number;
  category_code: string;
  fixture_type_code: string;
  fixture_name_ar?: string | null;
  fixture_name_en?: string | null;
  fixture_index: number;
  status: FixtureStatus;
  defects: string[];
  notes?: string | null;
  rating: number;
  has_photo: boolean;
  media_count: number;
  media_meta?: FacilityMediaMeta[] | null;
  history: FacilityHistoryEvent[];
  maintenance_ticket?: MaintenanceTicketInfo | null;
  ticket_status?: MaintenanceTicketStatus | null; // Read-only generated column in Postgres
  inspector_name?: string | null;
  inspector_id?: string | null;
  updated_at: string;
  is_deleted: boolean;
}

export interface FacilityMediaRow {
  fixture_id: string;
  slot_key: string;
  slot_type: 'primary' | 'media' | 'closure' | 'maximo' | 'rejection' | 'history';
  media_type: 'image' | 'video' | 'pdf';
  data_url: string;
  file_name?: string | null;
  history_event_id?: string | null;
  captured_by?: string | null;
  captured_at: string;
  updated_at: string;
}

function normalizeTicketForDb(
  ticket?: MaintenanceTicketInfo | null
): MaintenanceTicketInfo | null {
  if (!ticket || typeof ticket !== 'object') return null;
  const copy: MaintenanceTicketInfo = { ...ticket };
  // Never store heavy Base64 inline inside evaluations JSONB (media goes to facility_media)
  if (copy.closurePhotoBase64) {
    copy.hasClosurePhoto = true;
    delete copy.closurePhotoBase64;
  }
  if (copy.maximoAttachmentBase64) {
    copy.hasMaximoAttachment = true;
    delete copy.maximoAttachmentBase64;
  }
  if (copy.lastRejectionPhotoBase64) {
    copy.hasRejectionPhoto = true;
    delete copy.lastRejectionPhotoBase64;
  }
  return copy;
}

function normalizeHistoryForDb(
  history?: FacilityHistoryEvent[]
): FacilityHistoryEvent[] {
  if (!Array.isArray(history)) return [];
  return history.slice(0, 25).map((ev) => {
    const copy: FacilityHistoryEvent = { ...ev };
    if (Array.isArray(copy.media) && copy.media.length > 0 && !copy.mediaMeta) {
      copy.mediaMeta = copy.media.map((m) => ({
        id: m.id,
        type: m.type,
        name: m.name,
        capturedAt: m.capturedAt,
        capturedBy: m.capturedBy,
      }));
      copy.hasMedia = true;
    }
    delete copy.media;
    delete copy.maximoAttachmentUrl;
    return copy;
  });
}

/**
 * Converts a camelCase `FixtureEvaluation` into a clean Postgres `public.evaluations` write row.
 * Explicitly omits `ticket_status` (generated column in Postgres).
 */
export function evaluationToRow(
  evaluation: FixtureEvaluation
): Omit<EvaluationRow, 'ticket_status'> {
  const safeRating = Math.max(
    1,
    Math.min(5, Math.round(Number.isFinite(evaluation.rating) ? evaluation.rating : 5))
  );
  return {
    id: evaluation.id,
    building_id: evaluation.buildingId.toUpperCase(),
    wing_id: Number(evaluation.wingId) || 1,
    floor: Number(evaluation.floor) || 1,
    category_code: evaluation.categoryCode || 'BTH',
    fixture_type_code: evaluation.fixtureTypeCode || 'OTH',
    fixture_name_ar: evaluation.fixtureNameAr ?? null,
    fixture_name_en: evaluation.fixtureNameEn ?? null,
    fixture_index: Number(evaluation.fixtureIndex) || 1,
    status: evaluation.status || 'operational',
    defects: Array.isArray(evaluation.defects) ? evaluation.defects : [],
    notes: evaluation.notes ?? null,
    rating: safeRating,
    has_photo: Boolean(
      evaluation.hasPhoto ||
        (typeof evaluation.mediaCount === 'number' && evaluation.mediaCount > 0) ||
        (Array.isArray(evaluation.mediaMeta) && evaluation.mediaMeta.length > 0)
    ),
    media_count:
      typeof evaluation.mediaCount === 'number'
        ? evaluation.mediaCount
        : Array.isArray(evaluation.mediaMeta)
        ? evaluation.mediaMeta.length
        : evaluation.hasPhoto
        ? 1
        : 0,
    media_meta:
      Array.isArray(evaluation.mediaMeta) && evaluation.mediaMeta.length > 0
        ? evaluation.mediaMeta
        : null,
    history: normalizeHistoryForDb(evaluation.history),
    maintenance_ticket: normalizeTicketForDb(evaluation.maintenanceTicket),
    inspector_name: evaluation.inspectorName ?? null,
    inspector_id: evaluation.inspectorId ?? null,
    updated_at: evaluation.updatedAt || new Date().toISOString(),
    is_deleted: Boolean(evaluation.isDeleted),
  };
}

/**
 * Converts a Postgres `public.evaluations` row back into a lightweight `FixtureEvaluation`.
 */
export function rowToEvaluation(row: EvaluationRow): FixtureEvaluation {
  const result: FixtureEvaluation = {
    id: row.id,
    buildingId: row.building_id,
    wingId: Number(row.wing_id),
    floor: Number(row.floor),
    categoryCode: row.category_code,
    fixtureTypeCode: row.fixture_type_code,
    fixtureIndex: Number(row.fixture_index),
    status: row.status,
    defects: Array.isArray(row.defects) ? row.defects : [],
    rating: Number(row.rating) || 5,
    hasPhoto: Boolean(row.has_photo),
    mediaCount: Number(row.media_count) || 0,
    updatedAt: row.updated_at,
  };

  if (row.fixture_name_ar) result.fixtureNameAr = row.fixture_name_ar;
  if (row.fixture_name_en) result.fixtureNameEn = row.fixture_name_en;
  if (row.notes != null) result.notes = row.notes;
  if (Array.isArray(row.media_meta) && row.media_meta.length > 0) {
    result.mediaMeta = row.media_meta;
  }
  if (Array.isArray(row.history) && row.history.length > 0) {
    result.history = row.history;
  }
  if (row.maintenance_ticket) {
    result.maintenanceTicket = row.maintenance_ticket;
  } else if (row.ticket_status) {
    result.maintenanceTicket = { status: row.ticket_status };
  }
  if (row.inspector_name) result.inspectorName = row.inspector_name;
  if (row.inspector_id) result.inspectorId = row.inspector_id;
  if (row.is_deleted) result.isDeleted = true;

  return result;
}

function isMediaStringValid(val: unknown): val is string {
  return typeof val === 'string' && val.length > 32;
}

/**
 * Converts a `FacilityMediaVaultDoc` into normalized `(fixture_id, slot_key)` rows
 * for `public.facility_media`.
 */
export function vaultToMediaRows(
  fixtureId: string,
  vault: FacilityMediaVaultDoc,
  nowIso: string = new Date().toISOString()
): FacilityMediaRow[] {
  if (!fixtureId || !vault) return [];
  const rows: FacilityMediaRow[] = [];
  const updatedAt = vault.updatedAt || nowIso;

  const mediaItems = Array.isArray(vault.media)
    ? vault.media.filter((m) => m && isMediaStringValid(m.url))
    : [];

  if (isMediaStringValid(vault.photoBase64)) {
    const firstImgUrl = mediaItems.find((m) => m.type === 'image')?.url;
    if (!firstImgUrl || vault.photoBase64 !== firstImgUrl) {
      rows.push({
        fixture_id: fixtureId,
        slot_key: 'primary',
        slot_type: 'primary',
        media_type: 'image',
        data_url: vault.photoBase64,
        file_name: 'primary.jpg',
        history_event_id: null,
        captured_by: null,
        captured_at: updatedAt,
        updated_at: updatedAt,
      });
    }
  }

  mediaItems.forEach((m, idx) => {
    const safeId = m.id || `m_${idx}`;
    rows.push({
      fixture_id: fixtureId,
      slot_key: `media:${safeId}`,
      slot_type: 'media',
      media_type: m.type || 'image',
      data_url: m.url,
      file_name: m.name || `${safeId}.${m.type === 'pdf' ? 'pdf' : 'jpg'}`,
      history_event_id: null,
      captured_by: m.capturedBy || null,
      captured_at: m.capturedAt || updatedAt,
      updated_at: updatedAt,
    });
  });

  if (isMediaStringValid(vault.closurePhotoBase64)) {
    rows.push({
      fixture_id: fixtureId,
      slot_key: 'closure',
      slot_type: 'closure',
      media_type: 'image',
      data_url: vault.closurePhotoBase64,
      file_name: 'closure.jpg',
      history_event_id: null,
      captured_by: null,
      captured_at: updatedAt,
      updated_at: updatedAt,
    });
  }

  if (isMediaStringValid(vault.maximoAttachmentBase64)) {
    const inferredType =
      vault.maximoAttachmentType === 'pdf' ||
      vault.maximoAttachmentBase64.startsWith('data:application/pdf')
        ? 'pdf'
        : 'image';
    rows.push({
      fixture_id: fixtureId,
      slot_key: 'maximo',
      slot_type: 'maximo',
      media_type: inferredType,
      data_url: vault.maximoAttachmentBase64,
      file_name:
        vault.maximoAttachmentName ||
        (inferredType === 'pdf' ? 'maximo.pdf' : 'maximo.jpg'),
      history_event_id: null,
      captured_by: null,
      captured_at: updatedAt,
      updated_at: updatedAt,
    });
  }

  if (isMediaStringValid(vault.lastRejectionPhotoBase64)) {
    rows.push({
      fixture_id: fixtureId,
      slot_key: 'rejection',
      slot_type: 'rejection',
      media_type: 'image',
      data_url: vault.lastRejectionPhotoBase64,
      file_name: 'rejection.jpg',
      history_event_id: null,
      captured_by: null,
      captured_at: updatedAt,
      updated_at: updatedAt,
    });
  }

  if (vault.historyMediaById && typeof vault.historyMediaById === 'object') {
    for (const [evId, evMediaList] of Object.entries(vault.historyMediaById)) {
      if (!Array.isArray(evMediaList)) continue;
      evMediaList.forEach((m, idx) => {
        if (!m || !isMediaStringValid(m.url)) return;
        const safeMediaId = m.id || `hm_${idx}`;
        rows.push({
          fixture_id: fixtureId,
          slot_key: `history:${evId}:${safeMediaId}`,
          slot_type: 'history',
          media_type: m.type || 'image',
          data_url: m.url,
          file_name: m.name || `${safeMediaId}.jpg`,
          history_event_id: evId,
          captured_by: m.capturedBy || null,
          captured_at: m.capturedAt || updatedAt,
          updated_at: updatedAt,
        });
      });
    }
  }

  return rows;
}

/**
 * Reconstructs a unified `FacilityMediaVaultDoc` from `public.facility_media` rows.
 */
export function mediaRowsToVault(
  fixtureId: string,
  rows: FacilityMediaRow[]
): FacilityMediaVaultDoc | null {
  if (!fixtureId || !Array.isArray(rows) || rows.length === 0) return null;

  const sortedRows = [...rows].sort((a, b) =>
    (a.captured_at || '').localeCompare(b.captured_at || '')
  );

  const mediaList: FacilityMediaItem[] = [];
  const historyMediaById: Record<string, FacilityMediaItem[]> = {};
  let photoBase64: string | undefined;
  let closurePhotoBase64: string | undefined;
  let maximoAttachmentBase64: string | undefined;
  let maximoAttachmentName: string | undefined;
  let maximoAttachmentType: 'pdf' | 'image' | undefined;
  let lastRejectionPhotoBase64: string | undefined;
  let updatedAt = sortedRows[sortedRows.length - 1]?.updated_at || new Date().toISOString();

  for (const r of sortedRows) {
    if (!r || !isMediaStringValid(r.data_url)) continue;
    if (r.updated_at && r.updated_at > updatedAt) updatedAt = r.updated_at;

    if (r.slot_type === 'primary') {
      photoBase64 = r.data_url;
    } else if (r.slot_type === 'media') {
      const mId = r.slot_key.startsWith('media:')
        ? r.slot_key.slice('media:'.length)
        : r.slot_key;
      mediaList.push({
        id: mId,
        type: r.media_type || 'image',
        url: r.data_url,
        name: r.file_name || undefined,
        capturedAt: r.captured_at || updatedAt,
        capturedBy: r.captured_by || undefined,
      });
    } else if (r.slot_type === 'closure') {
      closurePhotoBase64 = r.data_url;
    } else if (r.slot_type === 'maximo') {
      maximoAttachmentBase64 = r.data_url;
      maximoAttachmentName = r.file_name || undefined;
      maximoAttachmentType = r.media_type === 'pdf' ? 'pdf' : 'image';
    } else if (r.slot_type === 'rejection') {
      lastRejectionPhotoBase64 = r.data_url;
    } else if (r.slot_type === 'history' && r.history_event_id) {
      const evId = r.history_event_id;
      if (!historyMediaById[evId]) historyMediaById[evId] = [];
      const prefix = `history:${evId}:`;
      const mId = r.slot_key.startsWith(prefix)
        ? r.slot_key.slice(prefix.length)
        : r.slot_key;
      historyMediaById[evId].push({
        id: mId,
        type: r.media_type || 'image',
        url: r.data_url,
        name: r.file_name || undefined,
        capturedAt: r.captured_at || updatedAt,
        capturedBy: r.captured_by || undefined,
      });
    }
  }

  if (!photoBase64 && mediaList.length > 0) {
    const firstImg = mediaList.find((m) => m.type === 'image');
    if (firstImg) photoBase64 = firstImg.url;
  }

  const vault: FacilityMediaVaultDoc = {
    id: `MEDIA_${fixtureId}`,
    fixtureId,
    buildingId: 'MEDIA_VAULT',
    photoBase64,
    media: mediaList.length > 0 ? mediaList : undefined,
    closurePhotoBase64,
    maximoAttachmentBase64,
    maximoAttachmentName,
    maximoAttachmentType,
    lastRejectionPhotoBase64,
    historyMediaById:
      Object.keys(historyMediaById).length > 0 ? historyMediaById : undefined,
    updatedAt,
  };

  if (
    !vault.photoBase64 &&
    !vault.media &&
    !vault.closurePhotoBase64 &&
    !vault.maximoAttachmentBase64 &&
    !vault.lastRejectionPhotoBase64 &&
    !vault.historyMediaById
  ) {
    return null;
  }

  return vault;
}
