// LIT-31 attachment limits, the mime allow-list, filename sanitising and the
// download headers. Pure: shared by the upload form (to refuse early) and the
// server (which is the one that enforces them).

/** Largest accepted file, in bytes (20 MB). */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** Most files accepted in one upload request. */
export const MAX_FILES_PER_UPLOAD = 10;

/** Longest stored filename, in UTF-8 bytes (the record title). */
export const MAX_FILENAME_BYTES = 200;

const IMAGE_MIME = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
  'image/tiff',
  'image/bmp',
  'image/svg+xml',
] as const;

const DOCUMENT_MIME = [
  'application/pdf',
  // Office (OOXML and legacy) and OpenDocument.
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/rtf',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  // Text. text/html is deliberately absent.
  'text/plain',
  'text/csv',
  'text/markdown',
  // Archives.
  'application/zip',
  'application/x-zip-compressed',
] as const;

/** Every mime type an upload may declare (lower case, no parameters). */
export const ALLOWED_MIME_TYPES: ReadonlySet<string> = new Set<string>([
  ...IMAGE_MIME,
  ...DOCUMENT_MIME,
]);

/**
 * Types a download may show inline: common raster images only. SVG, PDF and
 * everything else are served as attachments (the sandbox CSP below would
 * break a browser's PDF viewer anyway).
 */
const INLINE_MIME: ReadonlySet<string> = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

/** Raster types `sharp` can thumbnail. */
const THUMBNAIL_MIME: ReadonlySet<string> = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/tiff',
]);

/** `Image/PNG; charset=x` -> `image/png`; empty for a missing type. */
export function normalizeMime(type: string | null | undefined): string {
  return (type ?? '').split(';')[0].trim().toLowerCase();
}

export function isAllowedMime(type: string | null | undefined): boolean {
  return ALLOWED_MIME_TYPES.has(normalizeMime(type));
}

export function isInlineSafeMime(type: string | null | undefined): boolean {
  return INLINE_MIME.has(normalizeMime(type));
}

export function isThumbnailableMime(type: string | null | undefined): boolean {
  return THUMBNAIL_MIME.has(normalizeMime(type));
}

export type UploadRefusal =
  | { reason: 'too_many'; max: number }
  | { reason: 'empty'; name: string }
  | { reason: 'too_large'; name: string; max: number }
  | { reason: 'type'; name: string; type: string };

export interface UploadCandidate {
  name: string;
  size: number;
  type: string;
}

/**
 * Checks a whole upload against the limits before anything is stored: the
 * request is accepted only when every file passes (no partial uploads).
 */
export function checkUpload(files: readonly UploadCandidate[]): UploadRefusal[] {
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return [{ reason: 'too_many', max: MAX_FILES_PER_UPLOAD }];
  }
  const refusals: UploadRefusal[] = [];
  for (const file of files) {
    if (file.size <= 0) refusals.push({ reason: 'empty', name: file.name });
    else if (file.size > MAX_FILE_BYTES)
      refusals.push({ reason: 'too_large', name: file.name, max: MAX_FILE_BYTES });
    else if (!isAllowedMime(file.type))
      refusals.push({ reason: 'type', name: file.name, type: normalizeMime(file.type) });
  }
  return refusals;
}

// Control characters, the characters Windows and macOS forbid in names, and
// bidi overrides that could disguise an extension.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g;

const utf8 = new TextEncoder();

function truncateUtf8(text: string, maxBytes: number): string {
  if (utf8.encode(text).length <= maxBytes) return text;
  let out = '';
  for (const char of text) {
    if (utf8.encode(out + char).length > maxBytes) break;
    out += char;
  }
  return out;
}

/**
 * The stored title of an uploaded file: its last path segment, NFC, without
 * unsafe characters, trimmed of dots and spaces, at most MAX_FILENAME_BYTES
 * (keeping the extension), and never empty.
 */
export function sanitizeFilename(original: string): string {
  const base = original.split(/[/\\]/).pop() ?? '';
  let name = base
    .normalize('NFC')
    .replace(UNSAFE_CHARS, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  if (name === '' || /^_+$/.test(name)) return 'file';
  if (utf8.encode(name).length > MAX_FILENAME_BYTES) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
    const stem = truncateUtf8(
      name.slice(0, name.length - ext.length),
      MAX_FILENAME_BYTES - utf8.encode(ext).length,
    );
    name = stem.replace(/[\s.]+$/, '') + ext;
  }
  return name;
}

/**
 * `Content-Disposition` for a download: `attachment` unless the type is inline
 * safe and inline was asked for; an ASCII fallback plus RFC 5987 `filename*`.
 */
export function contentDisposition(
  filename: string,
  type: string | null | undefined,
  wantInline = false,
): string {
  const kind = wantInline && isInlineSafeMime(type) ? 'inline' : 'attachment';
  const safe = sanitizeFilename(filename);
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%;]/g, '_');
  const encoded = encodeURIComponent(safe).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Headers every blob response carries (downloads and thumbnails). */
export function downloadHeaders(
  filename: string,
  type: string | null | undefined,
  wantInline = false,
): Record<string, string> {
  const mime = normalizeMime(type);
  return {
    'Content-Type': isAllowedMime(mime) ? mime : 'application/octet-stream',
    'Content-Disposition': contentDisposition(filename, mime, wantInline),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
  };
}
