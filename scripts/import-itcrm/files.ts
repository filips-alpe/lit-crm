/**
 * LIT-35 step 21, `--files <dir>`: itcrm's `filelist.root`, scanned and planned (pure; the
 * writes are in `importFiles.ts`).
 *
 * - `rindubildes/<DataID>.jpg` is the row image: a file record attached to that record, pinned
 *   as its primary image, carrying the record's `photo_tagger` tags as LIT-33 annotations.
 * - `<order code>/...` (any depth) holds the files itcrm attached to rows of that order: a
 *   project file of the imported project with that code.
 * - The trash folder (`-atkritne`), hidden files, other top-level folders and files at the top
 *   level are skipped and reported; so is a file the app would refuse (empty, over 20 MB, a type
 *   not on the allow-list).
 *
 * Each file record carries `itcrm:file:<relative path>` in `references`, so a re-run skips it.
 */
import { lstat, readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { MAX_FILE_BYTES, isAllowedMime, sanitizeFilename } from '../../src/lib/files/limits';
import type { MappedStatus } from './plan';
import type { ItcrmPhotoTag } from './source';

export const ROW_IMAGE_DIR = 'rindubildes';
export const TRASH_DIR = '-atkritne';
/** itcrm shows a row image in a fixed 800x600 box; tags are pixels on that box. */
export const TAG_BOX = { width: 800, height: 600 } as const;

export interface FileEntry {
  /** Path below the root, `/`-separated. */
  rel: string;
  abs: string;
  size: number;
  mtime: Date;
}

/** Every regular file below `root` (symlinks are not followed), sorted by path. */
export async function scanFiles(root: string): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  async function walk(dir: string, rel: string): Promise<void> {
    for (const d of await readdir(dir, { withFileTypes: true })) {
      const abs = join(dir, d.name);
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) await walk(abs, r);
      else if (d.isFile()) {
        const st = await lstat(abs);
        out.push({ rel: r, abs, size: st.size, mtime: st.mtime });
      }
    }
  }
  await walk(root, '');
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rtf: 'application/rtf',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  zip: 'application/zip',
};

/** The mime type for a filename's extension, or null when the app would not accept it. */
export function mimeFor(name: string): string | null {
  const dot = name.lastIndexOf('.');
  const mime = dot > 0 ? EXT_MIME[name.slice(dot + 1).toLowerCase()] : undefined;
  return mime && isAllowedMime(mime) ? mime : null;
}

export const fileRef = (rel: string) => `itcrm:file:${rel}`;

/** A tag as a LIT-33 annotation rectangle (fractions of the image), or null when it is empty
 *  or lies wholly outside the box. Parts outside the box are clipped. */
export function tagRect(
  t: Pick<ItcrmPhotoTag, 'x' | 'y' | 'width' | 'height'>,
): { x: number; y: number; width: number; height: number } | null {
  const vals = [t.x, t.y, t.width, t.height];
  if (vals.some((v) => !Number.isFinite(v))) return null;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const x0 = clamp(t.x / TAG_BOX.width);
  const y0 = clamp(t.y / TAG_BOX.height);
  const x1 = clamp((t.x + t.width) / TAG_BOX.width);
  const y1 = clamp((t.y + t.height) / TAG_BOX.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export interface PlannedTag {
  x: number;
  y: number;
  width: number;
  height: number;
  message: string;
}

export type PlannedFile = {
  entry: FileEntry;
  name: string;
  mime: string;
  ref: string;
} & (
  | { kind: 'row-image'; dataId: number; tags: PlannedTag[] }
  | { kind: 'project-file'; orderId: number; orderCode: string }
);

export interface SkippedFile {
  rel: string;
  reason: string;
}

export interface FileAnomaly {
  kind: 'bad-file' | 'bad-tag';
  detail: string;
}

export interface FilesPlan {
  files: PlannedFile[];
  skipped: SkippedFile[];
  anomalies: FileAnomaly[];
  stats: {
    scanned: number;
    rowImages: number;
    projectFiles: number;
    tagsRead: number;
    tagsPlanned: number;
    tagsSkipped: number;
  };
}

export interface FilesPlanInput {
  entries: readonly FileEntry[];
  /** Imported orders: itcrm id -> code. */
  orders: ReadonlyMap<number, string>;
  /** Imported Data rows and their mapped status. */
  data: ReadonlyMap<number, MappedStatus>;
  tags: readonly ItcrmPhotoTag[];
}

export function planFiles(input: FilesPlanInput): FilesPlan {
  const files: PlannedFile[] = [];
  const skipped: SkippedFile[] = [];
  const anomalies: FileAnomaly[] = [];
  const byCode = new Map<string, number>();
  for (const [id, code] of input.orders) byCode.set(code, id);
  const byLowerCode = new Map<string, number[]>();
  for (const [id, code] of input.orders) {
    const k = code.toLowerCase();
    byLowerCode.set(k, [...(byLowerCode.get(k) ?? []), id]);
  }
  const orderFor = (folder: string): number | null => {
    const exact = byCode.get(folder);
    if (exact !== undefined) return exact;
    const ci = byLowerCode.get(folder.toLowerCase());
    return ci && ci.length === 1 ? ci[0] : null;
  };
  const tagsByPhoto = new Map<number, ItcrmPhotoTag[]>();
  for (const t of input.tags)
    tagsByPhoto.set(t.photoId, [...(tagsByPhoto.get(t.photoId) ?? []), t]);
  const taggedImages = new Set<number>();
  let tagsPlanned = 0;
  let tagsSkipped = 0;

  for (const entry of input.entries) {
    const parts = entry.rel.split('/');
    const skip = (reason: string) => skipped.push({ rel: entry.rel, reason });
    if (parts.some((p) => p.startsWith('.'))) {
      skip('hidden');
      continue;
    }
    if (parts[0] === TRASH_DIR) {
      skip('itcrm trash');
      continue;
    }
    if (parts.length === 1) {
      skip('not in a folder');
      continue;
    }
    const name = sanitizeFilename(posix.basename(entry.rel));
    const mime = mimeFor(entry.rel);
    const refuse = (): boolean => {
      let reason: string | null = null;
      if (!mime) reason = 'type not allowed';
      else if (entry.size === 0) reason = 'empty';
      else if (entry.size > MAX_FILE_BYTES) reason = 'over 20 MB';
      if (!reason) return false;
      skip(reason);
      anomalies.push({ kind: 'bad-file', detail: `${entry.rel}: ${reason}` });
      return true;
    };

    if (parts[0] === ROW_IMAGE_DIR) {
      const m = parts.length === 2 ? /^(\d+)\.jpe?g$/i.exec(parts[1]) : null;
      if (!m) {
        skip('not a row image name');
        continue;
      }
      const dataId = Number(m[1]);
      const status = input.data.get(dataId);
      if (status === undefined) {
        skip(`Data #${dataId} not imported`);
        continue;
      }
      if (status === 'TEMPLATE') {
        skip(`Data #${dataId} is a template`);
        continue;
      }
      if (refuse()) continue;
      const tags: PlannedTag[] = [];
      for (const t of tagsByPhoto.get(dataId) ?? []) {
        const rect = tagRect(t);
        const message = t.message.trim().slice(0, 500);
        if (!rect || !message) {
          tagsSkipped++;
          anomalies.push({
            kind: 'bad-tag',
            detail: `photo_tagger #${t.id}: ${rect ? 'empty message' : 'empty or outside the image'}`,
          });
          continue;
        }
        tags.push({ ...rect, message });
      }
      tagsPlanned += tags.length;
      taggedImages.add(dataId);
      files.push({
        kind: 'row-image',
        entry,
        name,
        mime: mime as string,
        ref: fileRef(entry.rel),
        dataId,
        tags,
      });
      continue;
    }

    const orderId = orderFor(parts[0]);
    if (orderId === null) {
      skip('folder is not an imported order code');
      continue;
    }
    if (refuse()) continue;
    files.push({
      kind: 'project-file',
      entry,
      name,
      mime: mime as string,
      ref: fileRef(entry.rel),
      orderId,
      orderCode: input.orders.get(orderId) as string,
    });
  }

  for (const [photoId, tags] of tagsByPhoto) {
    if (taggedImages.has(photoId)) continue;
    tagsSkipped += tags.length;
    anomalies.push({
      kind: 'bad-tag',
      detail: `${tags.length} photo_tagger row(s) of #${photoId}: no imported row image`,
    });
  }

  return {
    files,
    skipped,
    anomalies,
    stats: {
      scanned: input.entries.length,
      rowImages: files.filter((f) => f.kind === 'row-image').length,
      projectFiles: files.filter((f) => f.kind === 'project-file').length,
      tagsRead: input.tags.length,
      tagsPlanned,
      tagsSkipped,
    },
  };
}
