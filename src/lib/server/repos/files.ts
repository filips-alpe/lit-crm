import { prisma } from '$lib/prisma';
import { contextUserId } from '$lib/server/db/context';
import { recordAccess } from '$lib/server/db/amounts';
import { ForbiddenError } from '$lib/server/db/errors';
import { recordVersion } from '$lib/recordMerge';
import { MAX_FILE_BYTES, isAllowedMime, normalizeMime, sanitizeFilename } from '$lib/files/limits';
import {
  annotationMessageSchema,
  annotationRectSchema,
  fileBlobKeys,
  MAX_ANNOTATIONS,
  parseFileMeta,
  serializeFileMeta,
  type Annotation,
  type AnnotationRect,
  type FileMeta,
} from '$lib/files/meta';
import { fileStorage, newStorageKey, storageReference } from '$lib/files/storage/index.server';
import { storageKeyFromReferences } from '$lib/files/storage/keys';
import { THUMB_MIME, makeThumbnail } from '$lib/files/thumbnail.server';
import { deleteBlobs } from './fileBlobs';
import { MAX_ZIP_BYTES, MAX_ZIP_FILES } from '$lib/files/zip';
import {
  createRecord,
  deactivateRecord,
  purgeRecord,
  restoreRecord,
  updateRecord,
} from './records';

// Files (LIT-31/32/33) are records of the built-in, system `file` type: `recordId` = the parent
// record (an attachment) or null with one project link (a project file); `title` = the
// sanitised filename; `unit` = the mime type; `references` = `storage:<key>`; `text` = the
// metadata JSON (see $lib/files/meta). Who may see or change one is decided by the database:
// a file has its own permissions like any record (admin, its creator/assignee, grants, the
// projects it is linked to); reading or writing the parent gives none. Attaching a file needs
// write on the parent. This module never widens it.

export const FILE_TYPE_CODE = 'file';

/** The built-in type is missing (its migration did not run, or it was removed). */
export class FileTypeMissingError extends Error {
  constructor() {
    super(`The built-in "${FILE_TYPE_CODE}" type is missing`);
    this.name = 'FileTypeMissingError';
  }
}

/** No such file, or no such parent / project, as far as the acting user can see. */
export class FileNotFoundError extends Error {
  constructor(readonly id: string) {
    super(`File or parent ${id} not found`);
    this.name = 'FileNotFoundError';
  }
}

/** The bytes break the upload limits (empty, too large, or a type outside the allow-list). */
export class FileRefusedError extends Error {
  constructor(
    readonly reason: 'empty' | 'too_large' | 'type' | 'parent_is_file' | 'not_image' | 'invalid',
  ) {
    super(`File refused: ${reason}`);
    this.name = 'FileRefusedError';
  }
}

/** Where a file lives: under a record, or in a project. */
export type FileTarget = { parentId: string } | { projectId: string };

export interface FileRecord {
  id: string;
  name: string;
  mime: string;
  /** The blob key; callers authorise (by reading this record) before using it. */
  key: string | null;
  meta: FileMeta | null;
  parentId: string | null;
  projectIds: string[];
  status: 'ACTIVE' | 'INACTIVE';
  creatorId: string | null;
  createdAt: Date;
  version: string;
}

/** Id of the built-in file type. Only a `system` type counts. */
export async function fileTypeId(): Promise<string> {
  const type = await prisma.type.findUnique({
    where: { code: FILE_TYPE_CODE },
    select: { id: true, system: true },
  });
  if (!type?.system) throw new FileTypeMissingError();
  return type.id;
}

const fileSelect = {
  id: true,
  title: true,
  unit: true,
  references: true,
  text: true,
  recordId: true,
  status: true,
  creatorId: true,
  createdAt: true,
  updatedAt: true,
  projects: { select: { projectId: true } },
} as const;

type FileRow = {
  id: string;
  title: string | null;
  unit: string | null;
  references: string[];
  text: string | null;
  recordId: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  creatorId: string | null;
  createdAt: Date;
  updatedAt: Date;
  projects: { projectId: string }[];
};

function toFile(row: FileRow): FileRecord {
  return {
    id: row.id,
    name: row.title ?? '',
    mime: row.unit ?? '',
    key: storageKeyFromReferences(row.references),
    meta: parseFileMeta(row.text),
    parentId: row.recordId,
    projectIds: row.projects.map((p) => p.projectId),
    status: row.status,
    creatorId: row.creatorId,
    createdAt: row.createdAt,
    version: recordVersion(row.updatedAt),
  };
}

/** The parent must be a record the acting user may read (else not found) and write (else forbidden). */
async function assertTarget(target: FileTarget, fileType: string): Promise<void> {
  if ('parentId' in target) {
    const parent = await prisma.record.findUnique({
      where: { id: target.parentId },
      select: { typeId: true },
    });
    if (!parent) throw new FileNotFoundError(target.parentId);
    if (parent.typeId === fileType) throw new FileRefusedError('parent_is_file');
    if (!(await recordAccess([target.parentId])).get(target.parentId)?.canWrite)
      throw new ForbiddenError();
  } else {
    const project = await prisma.project.findUnique({
      where: { id: target.projectId },
      select: { id: true },
    });
    if (!project) throw new FileNotFoundError(target.projectId);
    // The right to put a record into the project is the link policy's to judge, on insert.
  }
}

export interface CreateFileInput {
  /** The original filename (sanitised here). */
  name: string;
  /** The mime type as uploaded. */
  type: string;
  body: Uint8Array;
  /** Extra metadata (LIT-33 `primary`, annotations). Size, dimensions and the thumbnail are
   *  set here: an image gets a thumbnail blob, deleted with the body if the record write fails. */
  meta?: Omit<FileMeta, 'size' | 'width' | 'height' | 'thumbKey'>;
}

/**
 * Store a file: the blob first, then its record, created by the acting user. When the record
 * write fails (refused, or any other error) every blob the record would have named is deleted,
 * so a failed upload leaves nothing behind.
 */
export async function createFile(target: FileTarget, input: CreateFileInput): Promise<FileRecord> {
  const mime = normalizeMime(input.type);
  const size = input.body.byteLength;
  if (size === 0) throw new FileRefusedError('empty');
  if (size > MAX_FILE_BYTES) throw new FileRefusedError('too_large');
  if (!isAllowedMime(mime)) throw new FileRefusedError('type');

  const typeId = await fileTypeId();
  await assertTarget(target, typeId);

  const key = newStorageKey();
  const thumb = await makeThumbnail(input.body, mime);
  const thumbKey = thumb ? newStorageKey() : undefined;
  const text = serializeFileMeta({
    ...input.meta,
    size,
    ...(thumb ? { width: thumb.width, height: thumb.height, thumbKey } : {}),
  });
  const references = [storageReference(key)];
  const storage = fileStorage();
  try {
    if (thumb && thumbKey) await storage.put(thumbKey, thumb.body, THUMB_MIME);
    await storage.put(key, input.body, mime);
    const created = await createRecord({
      typeId,
      title: sanitizeFilename(input.name),
      unit: mime,
      references,
      text,
      creatorId: contextUserId() ?? null,
      ...('parentId' in target
        ? { recordId: target.parentId }
        : { projectIds: [target.projectId] }),
    });
    return getFile(created.id);
  } catch (e) {
    await deleteBlobs(fileBlobKeys(references, text));
    throw e;
  }
}

export interface ListFilesOptions {
  /** Which files: ACTIVE (default), INACTIVE (the trash) or both. */
  status?: 'ACTIVE' | 'INACTIVE' | 'all';
}

/**
 * The files of a record, or a project's own files (not those of its records), oldest first.
 * A parent / project the acting user cannot read is {@link FileNotFoundError}.
 */
export async function listFiles(
  target: FileTarget,
  options: ListFilesOptions = {},
): Promise<FileRecord[]> {
  const typeId = await fileTypeId();
  const status = options.status ?? 'ACTIVE';
  let where;
  if ('parentId' in target) {
    const parent = await prisma.record.findUnique({
      where: { id: target.parentId },
      select: { id: true },
    });
    if (!parent) throw new FileNotFoundError(target.parentId);
    where = { recordId: target.parentId };
  } else {
    const project = await prisma.project.findUnique({
      where: { id: target.projectId },
      select: { id: true },
    });
    if (!project) throw new FileNotFoundError(target.projectId);
    where = { recordId: null, projects: { some: { projectId: target.projectId } } };
  }
  const rows = await prisma.record.findMany({
    where: { typeId, ...where, ...(status === 'all' ? {} : { status }) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: fileSelect,
  });
  return rows.map(toFile);
}

/** A file the acting user may read, or {@link FileNotFoundError}. */
export async function getFile(id: string): Promise<FileRecord> {
  const typeId = await fileTypeId();
  const row = await prisma.record.findFirst({ where: { id, typeId }, select: fileSelect });
  if (!row) throw new FileNotFoundError(id);
  return toFile(row);
}

/** Trash a file (soft delete, LIT-23 rules: needs WRITE, version-guarded when given). */
export async function deactivateFile(
  id: string,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  await getFile(id);
  await deactivateRecord(id, options);
  return getFile(id);
}

/** Restore a trashed file (same checks). */
export async function restoreFile(
  id: string,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  await getFile(id);
  await restoreRecord(id, options);
  return getFile(id);
}

/** Hard-delete a trashed file and its blobs (see {@link purgeRecord}). */
export async function purgeFile(id: string): Promise<void> {
  await getFile(id);
  await purgeRecord(id);
}

/**
 * Rename a file (LIT-32): the name is sanitised like an upload's; needs WRITE on the file record
 * itself, version-guarded when given.
 */
export async function renameFile(
  id: string,
  name: string,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  await getFile(id);
  if (!name.trim()) throw new FileRefusedError('invalid');
  await updateRecord(id, { title: sanitizeFilename(name) }, options);
  return getFile(id);
}

/** The record a file in a project's Files tab belongs to (null: a project file). */
export interface ProjectFileRecordRef {
  id: string;
  title: string | null;
  typeCode: string;
  typeColor: string;
}

export interface ProjectFileEntry {
  file: FileRecord;
  record: ProjectFileRecordRef | null;
}

/**
 * A project's Files tab (LIT-32): its own files (`status` as in {@link listFiles}) followed by
 * the active attachments of the active records linked to it, each with its record. Only what
 * the acting user may read is listed (the database decides from each file's own permissions). A project the user cannot read is {@link FileNotFoundError}.
 */
export async function listProjectFiles(
  projectId: string,
  options: ListFilesOptions = {},
): Promise<ProjectFileEntry[]> {
  const own = await listFiles({ projectId }, options);
  const typeId = await fileTypeId();
  const rows = await prisma.record.findMany({
    where: {
      typeId,
      status: 'ACTIVE',
      record: { status: 'ACTIVE', projects: { some: { projectId } } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      ...fileSelect,
      record: { select: { id: true, title: true, type: { select: { code: true, color: true } } } },
    },
  });
  return [
    ...own.map((file) => ({ file, record: null })),
    ...rows.flatMap((row) =>
      row.record
        ? [
            {
              file: toFile(row),
              record: {
                id: row.record.id,
                title: row.record.title,
                typeCode: row.record.type.code,
                typeColor: row.record.type.color,
              },
            },
          ]
        : [],
    ),
  ];
}

/** Most files and bytes one zip download may hold (LIT-32; defined with the zip helpers). */
export { MAX_ZIP_BYTES, MAX_ZIP_FILES };

export class ZipTooLargeError extends Error {
  constructor(readonly reason: 'files' | 'bytes') {
    super(`Zip refused: too many ${reason}`);
    this.name = 'ZipTooLargeError';
  }
}

/**
 * The files of a zip download from a project's Files tab: the requested ids that are listed
 * there for the acting user (active, readable; anything else is silently left out), in the
 * tab's order. Refuses before any byte is read when the selection breaks the caps.
 */
export async function projectZipSelection(
  projectId: string,
  ids: readonly string[],
): Promise<FileRecord[]> {
  if (ids.length > MAX_ZIP_FILES) throw new ZipTooLargeError('files');
  const wanted = new Set(ids);
  const files = (await listProjectFiles(projectId))
    .map((e) => e.file)
    .filter((f) => wanted.has(f.id) && f.status === 'ACTIVE' && f.key);
  const bytes = files.reduce((sum, f) => sum + (f.meta?.size ?? 0), 0);
  if (bytes > MAX_ZIP_BYTES) throw new ZipTooLargeError('bytes');
  return files;
}

// ---- LIT-33: primary image and annotations ------------------------------------------------
// Both live in the file record's metadata (`text`), so RLS, the version guard and history are
// the file record's: a write needs WRITE on the file itself. Only raster images (those with a thumbnail and dimensions) take either.

/** A file that can be pinned or annotated: a raster image with known dimensions. */
export function isAnnotatableImage(meta: FileMeta | null): meta is FileMeta & {
  width: number;
  height: number;
  thumbKey: string;
} {
  return !!meta?.thumbKey && !!meta.width && !!meta.height;
}

async function imageFile(id: string): Promise<FileRecord & { meta: FileMeta }> {
  const file = await getFile(id);
  if (!isAnnotatableImage(file.meta)) throw new FileRefusedError('not_image');
  return { ...file, meta: file.meta };
}

async function writeMeta(
  id: string,
  meta: FileMeta,
  options: { expectedVersion?: string },
): Promise<FileRecord> {
  await updateRecord(id, { text: serializeFileMeta(meta) }, options);
  return getFile(id);
}

/**
 * Pin (or unpin) an attachment as its record's primary image. Pinning unpins the record's other
 * files the acting user may write (a file has its own permissions, so a sibling they cannot
 * write keeps its pin); with none pinned the oldest active image is the primary.
 */
export async function setPrimaryFile(
  id: string,
  primary: boolean,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  const file = await imageFile(id);
  if (!file.parentId) throw new FileRefusedError('invalid');
  const rest: FileMeta = { ...file.meta };
  delete rest.primary;
  const updated = await writeMeta(id, primary ? { ...rest, primary: true } : rest, options);
  if (primary) {
    const siblings = (await listFiles({ parentId: file.parentId }, { status: 'all' })).filter(
      (sib): sib is FileRecord & { meta: FileMeta } => sib.id !== id && !!sib.meta?.primary,
    );
    const access = await recordAccess(siblings.map((sib) => sib.id));
    for (const sib of siblings) {
      if (!access.get(sib.id)?.canWrite) continue;
      const sibRest: FileMeta = { ...sib.meta };
      delete sibRest.primary;
      await updateRecord(sib.id, { text: serializeFileMeta(sibRest) });
    }
  }
  return updated;
}

/** The primary image of each given record (pinned, else the oldest active image), by parent id.
 *  Only files the acting user may read are considered; records with no image are absent. */
export async function primaryImages(parentIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (parentIds.length === 0) return out;
  const typeId = await fileTypeId();
  const rows = await prisma.record.findMany({
    where: { typeId, recordId: { in: [...parentIds] }, status: 'ACTIVE' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, recordId: true, text: true },
  });
  const pinned = new Set<string>();
  for (const row of rows) {
    const meta = parseFileMeta(row.text);
    if (!row.recordId || !isAnnotatableImage(meta)) continue;
    if (meta.primary && !pinned.has(row.recordId)) {
      out.set(row.recordId, row.id);
      pinned.add(row.recordId);
    } else if (!out.has(row.recordId)) {
      out.set(row.recordId, row.id);
    }
  }
  return out;
}

export interface AnnotationInput extends AnnotationRect {
  message: string;
}

function parseRect(input: AnnotationRect): AnnotationRect {
  const parsed = annotationRectSchema.safeParse(input);
  if (!parsed.success) throw new FileRefusedError('invalid');
  return parsed.data;
}

function parseMessage(message: string): string {
  const parsed = annotationMessageSchema.safeParse(message);
  if (!parsed.success) throw new FileRefusedError('invalid');
  return parsed.data;
}

async function authorName(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const user = await prisma.user
    .findUnique({ where: { id: userId }, select: { name: true } })
    .catch(() => null);
  return user?.name ?? null;
}

/** Add a labelled rectangle to an image, written by the acting user. */
export async function addAnnotation(
  id: string,
  input: AnnotationInput,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  const file = await imageFile(id);
  const rect = parseRect(input);
  const message = parseMessage(input.message);
  const annotations = file.meta.annotations ?? [];
  if (annotations.length >= MAX_ANNOTATIONS) throw new FileRefusedError('invalid');
  const authorId = contextUserId() ?? null;
  const annotation: Annotation = {
    id: crypto.randomUUID(),
    ...rect,
    message,
    authorId,
    authorName: await authorName(authorId),
    createdAt: new Date().toISOString(),
  };
  return writeMeta(id, { ...file.meta, annotations: [...annotations, annotation] }, options);
}

/** Move, resize or relabel one annotation (its author and time stay). */
export async function updateAnnotation(
  id: string,
  annotationId: string,
  patch: Partial<AnnotationInput>,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  const file = await imageFile(id);
  const annotations = file.meta.annotations ?? [];
  const current = annotations.find((a) => a.id === annotationId);
  if (!current) throw new FileNotFoundError(annotationId);
  const rect = parseRect({
    x: patch.x ?? current.x,
    y: patch.y ?? current.y,
    width: patch.width ?? current.width,
    height: patch.height ?? current.height,
  });
  const message = patch.message === undefined ? current.message : parseMessage(patch.message);
  const next = annotations.map((a) => (a.id === annotationId ? { ...a, ...rect, message } : a));
  return writeMeta(id, { ...file.meta, annotations: next }, options);
}

/** Remove one annotation. */
export async function deleteAnnotation(
  id: string,
  annotationId: string,
  options: { expectedVersion?: string } = {},
): Promise<FileRecord> {
  const file = await imageFile(id);
  const annotations = file.meta.annotations ?? [];
  if (!annotations.some((a) => a.id === annotationId)) throw new FileNotFoundError(annotationId);
  const next = annotations.filter((a) => a.id !== annotationId);
  return writeMeta(id, { ...file.meta, annotations: next }, options);
}
