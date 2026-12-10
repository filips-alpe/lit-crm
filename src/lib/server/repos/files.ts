import { prisma } from '$lib/prisma';
import { contextUserId } from '$lib/server/db/context';
import { recordAccess } from '$lib/server/db/amounts';
import { ForbiddenError } from '$lib/server/db/errors';
import { recordVersion } from '$lib/recordMerge';
import { MAX_FILE_BYTES, isAllowedMime, normalizeMime, sanitizeFilename } from '$lib/files/limits';
import { fileBlobKeys, parseFileMeta, serializeFileMeta, type FileMeta } from '$lib/files/meta';
import { fileStorage, newStorageKey, storageReference } from '$lib/files/storage/index.server';
import { storageKeyFromReferences } from '$lib/files/storage/keys';
import { THUMB_MIME, makeThumbnail } from '$lib/files/thumbnail.server';
import { deleteBlobs } from './fileBlobs';
import { createRecord, deactivateRecord, purgeRecord, restoreRecord } from './records';

// Files (LIT-31/32/33) are records of the built-in, system `file` type: `recordId` = the parent
// record (an attachment) or null with one project link (a project file); `title` = the
// sanitised filename; `unit` = the mime type; `references` = `storage:<key>`; `text` = the
// metadata JSON (see $lib/files/meta). Who may see or change one is decided by the database
// (a parented file follows its parent, a project file its project); this module never widens it.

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
  constructor(readonly reason: 'empty' | 'too_large' | 'type' | 'parent_is_file') {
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
