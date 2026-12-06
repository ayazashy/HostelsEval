// ============================================================================
// Pure URL, Data-URI & CSV Formula-Injection Sanitization Utilities
// Zero Runtime Dependencies (Browser & Node 24 Compatible)
// ============================================================================

/**
 * Validates external URLs strictly against http:// and https:// protocols.
 * Rejects javascript:, vbscript:, data:, file:, etc.
 */
export function sanitizeSafeHttpUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (/^(javascript|vbscript|data|file):/i.test(trimmed)) {
    return undefined;
  }
  const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const SAFE_MEDIA_DATA_URI_REGEX =
  /^data:(image\/(?:jpeg|jpg|png|webp|gif)|application\/pdf|video\/(?:mp4|webm));base64,[A-Za-z0-9+/=]+$/i;

/**
 * Allows ONLY vetted safe Base64 media MIME types (raster images, PDF, MP4/WebM)
 * or safe http(s) URLs. Blocks SVG scripts, HTML data URIs, and javascript: URIs.
 */
export function sanitizeSafeMediaDataUrl(url?: string): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (SAFE_MEDIA_DATA_URI_REGEX.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return sanitizeSafeHttpUrl(trimmed);
  }
  return undefined;
}

/**
 * Neutralizes spreadsheet formula injection (CSV Injection / DDE attacks) by
 * prefixing a leading single quote when a cell starts with =, +, -, @, tab, or CR.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value == null ? '' : String(value);
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}
