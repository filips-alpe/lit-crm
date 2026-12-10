/**
 * LIT-35 step 21: the files of `--files <dir>` as file records (LIT-31/32/33), on the owner
 * connection. Blobs go through the app's storage interface (`FILE_STORAGE`, as the app reads
 * it); the records are written in one `$transaction([...])`. When that fails, every blob this
 * run wrote is deleted, so a failed run leaves no orphans. A file whose `itcrm:file:<path>`
 * reference is already on a record is skipped (idempotent).
 *
 * Owner-connection writes are not captured in history, so the parent record shows no "file
 * added" entry for an imported file.
 */
import { readFile } from 'node:fs/promises';
import type { PrismaClient } from '../../generated/prisma/client';
import { parseFileMeta, serializeFileMeta, type FileMeta } from '../../src/lib/files/meta';
import { newStorageKey, storageReference } from '../../src/lib/files/storage/keys';
import type { FileStorage } from '../../src/lib/files/storage/types';
import { THUMB_MIME, makeThumbnail } from '../../src/lib/files/thumbnail.server';
import type { FilesPlan, PlannedFile } from './files';
import { existingRefs, ImportFailedError, type Op, type TableResult } from './importEntities';
import { itcrmRef } from './plan';

export interface FilesResult {
  created: number;
  rowImages: number;
  projectFiles: number;
  annotations: number;
  alreadyThere: number;
  /** Planned files whose record or project is missing in the target (not created). */
  noTarget: string[];
  plan: FilesPlan;
}

export interface FilesOptions {
  done: TableResult[];
  /** Test hook: called with the record ops before they run; may append to them. */
  onBatch?: (ops: Op[]) => void;
}

export async function importFiles(
  db: PrismaClient,
  storage: FileStorage,
  plan: FilesPlan,
  opts: FilesOptions,
): Promise<FilesResult> {
  const fail = (e: unknown) => new ImportFailedError('Files', e, opts.done);
  const fileType = await db.type.findUnique({
    where: { code: 'file' },
    select: { id: true, system: true },
  });
  if (!fileType?.system) throw fail(new Error('the system file type is missing'));

  const there = await existingRefs(db, 'file');
  const records = await existingRefs(db, 'Data');
  const projects = new Map(
    (await db.project.findMany({ select: { id: true, code: true } })).map((p) => [p.code, p.id]),
  );
  const todo = plan.files.filter((f) => !there.has(f.ref));
  const noTarget: string[] = [];
  const targets = new Map<PlannedFile, { recordId: string } | { projectId: string }>();
  for (const f of todo) {
    const target =
      f.kind === 'row-image' ? records.get(itcrmRef('Data', f.dataId)) : projects.get(f.orderCode);
    if (!target) noTarget.push(f.entry.rel);
    else targets.set(f, f.kind === 'row-image' ? { recordId: target } : { projectId: target });
  }

  // A parent that already has a pinned image keeps it.
  const parentIds = [...targets.values()].flatMap((t) => ('recordId' in t ? [t.recordId] : []));
  const pinned = new Set<string>();
  if (parentIds.length) {
    const siblings = await db.record.findMany({
      where: { typeId: fileType.id, recordId: { in: parentIds }, status: 'ACTIVE' },
      select: { recordId: true, text: true },
    });
    for (const s of siblings)
      if (s.recordId && parseFileMeta(s.text)?.primary) pinned.add(s.recordId);
  }

  const written: string[] = [];
  const ops: Op[] = [];
  let annotations = 0;
  try {
    for (const [f, target] of targets) {
      const body = new Uint8Array(await readFile(f.entry.abs));
      const key = newStorageKey();
      const thumb = await makeThumbnail(body, f.mime);
      const thumbKey = thumb ? newStorageKey() : undefined;
      const meta: FileMeta = {
        size: body.byteLength,
        ...(thumb ? { width: thumb.width, height: thumb.height, thumbKey } : {}),
      };
      if (f.kind === 'row-image' && 'recordId' in target) {
        if (!pinned.has(target.recordId)) {
          meta.primary = true;
          pinned.add(target.recordId);
        }
        if (f.tags.length) {
          meta.annotations = f.tags.map((t) => ({
            id: crypto.randomUUID(),
            ...t,
            authorId: null,
            authorName: null,
            createdAt: f.entry.mtime.toISOString(),
          }));
          annotations += f.tags.length;
        }
      }
      const text = serializeFileMeta(meta);
      if (thumb && thumbKey) {
        await storage.put(thumbKey, thumb.body, THUMB_MIME);
        written.push(thumbKey);
      }
      await storage.put(key, body, f.mime);
      written.push(key);
      ops.push(
        db.record.create({
          data: {
            typeId: fileType.id,
            title: f.name,
            unit: f.mime,
            references: [storageReference(key), f.ref],
            text,
            status: 'ACTIVE',
            creatorId: null,
            createdAt: f.entry.mtime,
            ...('recordId' in target
              ? { recordId: target.recordId }
              : { projects: { create: { projectId: target.projectId } } }),
          },
        }),
      );
    }
    opts.onBatch?.(ops);
    if (ops.length) await db.$transaction(ops);
  } catch (e) {
    for (const k of written) await storage.delete(k).catch(() => undefined);
    throw fail(e);
  }

  const created = [...targets.keys()];
  return {
    created: created.length,
    rowImages: created.filter((f) => f.kind === 'row-image').length,
    projectFiles: created.filter((f) => f.kind === 'project-file').length,
    annotations,
    alreadyThere: plan.files.length - todo.length,
    noTarget,
    plan,
  };
}
