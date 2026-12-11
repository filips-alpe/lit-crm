import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { RecordConflictError } from '$lib/recordMerge';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { setFileStorageForTests } from '$lib/files/storage/index.server';
import { serializeFileMeta } from '$lib/files/meta';
import {
  createFile,
  deactivateFile,
  FileNotFoundError,
  FileRefusedError,
  listProjectFiles,
  MAX_ZIP_BYTES,
  MAX_ZIP_FILES,
  projectZipSelection,
  purgeFile,
  renameFile,
  restoreFile,
  ZipTooLargeError,
  type CreateFileInput,
} from './files';
import { listProjectHistory, listRecordHistory } from './history';
import { deactivateRecord } from './records';

// LIT-32 project files under RLS (see makeWorld): alice creates project P and R1 (in P); bob
// creates R2; dora reads R2 through a READ grant; Rh is hidden. Project files are `file` records
// with no parent, linked to the project; the Files tab also lists its records' attachments.

let w: World;
let dir: string;
let store: LocalFileStorage;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
  dir = await mkdtemp(join(tmpdir(), 'lit-project-files-'));
  store = new LocalFileStorage(dir);
  setFileStorageForTests(store);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  setFileStorageForTests(null);
  await rm(dir, { recursive: true, force: true });
});

const pdf = (name = 'brief.pdf'): CreateFileInput => ({
  name,
  type: 'application/pdf',
  body: new TextEncoder().encode('%PDF-1.4 hello'),
});
const addToProject = (uid: string, name = 'brief.pdf') =>
  runAs(uid, () => createFile({ projectId: w.project.id }, pdf(name)));
const attach = (uid: string, parentId: string, name: string) =>
  runAs(uid, () => createFile({ parentId }, pdf(name)));
const tab = (uid: string, status?: 'ACTIVE' | 'INACTIVE' | 'all') =>
  runAs(uid, async () =>
    (await listProjectFiles(w.project.id, { status })).map(
      (e) => `${e.file.name}@${e.record?.title ?? '-'}`,
    ),
  );
const link = (recordId: string) =>
  prismaOwner.projectRecord.create({ data: { projectId: w.project.id, recordId } });
const readGrant = (userId: string) =>
  prismaOwner.grant.create({ data: { userId, projectId: w.project.id, level: 'READ' } });

describe('the Files tab list', () => {
  it('lists project files first, then readable attachments of the project’s records', async () => {
    await addToProject(w.alice.id, 'brief.pdf');
    await attach(w.alice.id, w.r1.id, 'r1.pdf');
    await attach(w.bob.id, w.r2.id, 'r2.pdf');
    await link(w.r2.id); // the project's creator reads R2 through the project
    const r3 = await prismaOwner.record.create({
      data: { typeId: w.type.id, title: 'R3', creatorId: w.bob.id } as never,
    });
    await attach(w.bob.id, r3.id, 'unlinked-elsewhere.pdf');
    // alice reads R2 through the project, but not bob's file on it: a file has its own rules
    expect(await tab(w.alice.id)).toEqual(['brief.pdf@-', 'r1.pdf@R1']);
    expect(await tab(w.admin.id)).toEqual(['brief.pdf@-', 'r1.pdf@R1', 'r2.pdf@R2']);
    const [, entry] = await runAs(w.alice.id, () => listProjectFiles(w.project.id));
    expect(entry.record).toMatchObject({ id: w.r1.id, title: 'R1', typeCode: w.type.code });
  });

  it('leaves out files of hidden and inactive records, and trashed attachments', async () => {
    await link(w.rh.id);
    await prismaOwner.record.update({ where: { id: w.rh.id }, data: { hidden: false } });
    await attach(w.alice.id, w.rh.id, 'rh.pdf');
    await prismaOwner.record.update({ where: { id: w.rh.id }, data: { hidden: true } });
    const r1file = await attach(w.alice.id, w.r1.id, 'trashed.pdf');
    await runAs(w.alice.id, () => deactivateFile(r1file.id));
    expect(await tab(w.alice.id)).toEqual([]);
    expect(await tab(w.admin.id)).toEqual(['rh.pdf@Rh']);
    await runAs(w.alice.id, () => deactivateRecord(w.r1.id));
    await runAs(w.alice.id, () => restoreFile(r1file.id));
    expect(await tab(w.alice.id)).toEqual([]);
  });

  it('a project the user cannot read is not found; a READ grant shows its files', async () => {
    await addToProject(w.alice.id);
    await expect(tab(w.bob.id)).rejects.toBeInstanceOf(FileNotFoundError);
    await readGrant(w.bob.id);
    expect(await tab(w.bob.id)).toContain('brief.pdf@-');
  });

  it('the trash lists trashed project files only', async () => {
    const f = await addToProject(w.alice.id, 'old.pdf');
    await addToProject(w.alice.id, 'new.pdf');
    await runAs(w.alice.id, () => deactivateFile(f.id));
    expect(await tab(w.alice.id, 'INACTIVE')).toEqual(['old.pdf@-']);
    expect(await tab(w.alice.id)).toEqual(['new.pdf@-']);
    expect(await tab(w.alice.id, 'all')).toEqual(['old.pdf@-', 'new.pdf@-']);
  });
});

describe('rename', () => {
  it('sanitises the name and needs WRITE; the version guards it', async () => {
    const f = await addToProject(w.alice.id);
    const renamed = await runAs(w.alice.id, () => renameFile(f.id, '../Plan:v2.pdf'));
    expect(renamed.name).toBe('Plan_v2.pdf');
    await expect(
      runAs(w.alice.id, () => renameFile(f.id, 'x.pdf', { expectedVersion: f.version })),
    ).rejects.toBeInstanceOf(RecordConflictError);
    await expect(runAs(w.alice.id, () => renameFile(f.id, '  '))).rejects.toBeInstanceOf(
      FileRefusedError,
    );
    await readGrant(w.bob.id);
    await expect(runAs(w.bob.id, () => renameFile(f.id, 'mine.pdf'))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(runAs(w.dora.id, () => renameFile(f.id, 'mine.pdf'))).rejects.toBeInstanceOf(
      FileNotFoundError,
    );
  });

  it('renames an attachment under its own rules', async () => {
    const f = await attach(w.bob.id, w.r2.id, 'a.pdf');
    // dora reads R2 (record grant); a READ grant on the file lets her see it, not rename it
    await prismaOwner.grant.create({ data: { userId: w.dora.id, recordId: f.id, level: 'READ' } });
    await expect(runAs(w.dora.id, () => renameFile(f.id, 'b.pdf'))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect((await runAs(w.bob.id, () => renameFile(f.id, 'b.pdf'))).name).toBe('b.pdf');
    const history = await runAs(w.bob.id, () => listRecordHistory(w.r2.id));
    expect(history.entries[0]).toMatchObject({ kind: 'file', fileName: 'b.pdf' });
  });
});

describe('purge', () => {
  it('needs the trash and the right to delete; removes the blob', async () => {
    const f = await addToProject(w.alice.id);
    await expect(runAs(w.alice.id, () => purgeFile(f.id))).rejects.toThrow(/inactive|ACTIVE/i);
    await runAs(w.alice.id, () => deactivateFile(f.id));
    await readGrant(w.bob.id);
    await expect(runAs(w.bob.id, () => purgeFile(f.id))).rejects.toBeInstanceOf(ForbiddenError);
    await runAs(w.alice.id, () => purgeFile(f.id));
    expect(await store.get(f.key!)).toBeNull();
    expect(await prismaOwner.record.findUnique({ where: { id: f.id } })).toBeNull();
  });
});

describe('project history', () => {
  const fileRows = async (uid: string) =>
    (await runAs(uid, () => listProjectHistory(w.project.id))).entries
      .filter((e) => e.kind === 'file')
      .map((e) => `${e.action}:${e.fileName}:${e.changed.join(',')}`)
      .reverse();

  it('shows add, rename, trash, restore and removal of a project file', async () => {
    const f = await addToProject(w.alice.id, 'a.pdf');
    await runAs(w.alice.id, () => renameFile(f.id, 'b.pdf'));
    await runAs(w.alice.id, () => deactivateFile(f.id));
    await runAs(w.alice.id, () => restoreFile(f.id));
    await runAs(w.alice.id, () => deactivateFile(f.id));
    await runAs(w.alice.id, () => purgeFile(f.id));
    const want = [
      'INSERT:a.pdf:',
      'UPDATE:b.pdf:name',
      'UPDATE:b.pdf:status',
      'UPDATE:b.pdf:status',
      'UPDATE:b.pdf:status',
      'DELETE:b.pdf:',
    ];
    expect(await fileRows(w.alice.id)).toEqual(want);
    const page = await runAs(w.alice.id, () => listProjectHistory(w.project.id));
    expect(page.entries.find((e) => e.kind === 'file')?.actorName).toBe('ALICE');
    await readGrant(w.bob.id);
    expect(await fileRows(w.bob.id)).toEqual(want);
    expect(await fileRows(w.dora.id)).toEqual([]);
  });

  it('attachments of the project’s records are not project history; a non-admin sees only id, name, status', async () => {
    await attach(w.alice.id, w.r1.id, 'r1.pdf');
    expect(await fileRows(w.alice.id)).toEqual([]);
    await addToProject(w.alice.id, 'p.pdf');
    await readGrant(w.bob.id);
    const [, , rows] = await prismaOwner.$transaction([
      prismaOwner.$executeRaw`SELECT set_config('app.user_id', ${w.bob.id}, true)`,
      prismaOwner.$executeRawUnsafe('SET LOCAL ROLE lit_app'),
      prismaOwner.$queryRaw<{ data: Record<string, unknown> }[]>`
        SELECT data FROM lit_project_history(${w.project.id}) WHERE "tableName" = 'lit_project_file'`,
    ]);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0].data).sort()).toEqual(['fileId', 'name', 'status']);
  });

  it('a change made while the file is hidden is the admin’s alone', async () => {
    const f = await addToProject(w.alice.id, 'a.pdf');
    await prismaOwner.record.update({ where: { id: f.id }, data: { hidden: true } });
    await runAs(w.admin.id, () => renameFile(f.id, 'secret.pdf'));
    expect(await fileRows(w.alice.id)).toEqual(['INSERT:a.pdf:']);
    expect(await fileRows(w.admin.id)).toEqual(['INSERT:a.pdf:', 'UPDATE:secret.pdf:name']);
  });

  it('owner-path writes (seeds, scripts) are not captured', async () => {
    const f = await addToProject(w.alice.id, 'a.pdf');
    await prismaOwner.record.update({ where: { id: f.id }, data: { title: 'seeded.pdf' } });
    expect(await fileRows(w.alice.id)).toEqual(['INSERT:a.pdf:']);
  });

  it('an owner-path delete of a project file deletes it, uncaptured', async () => {
    const f = await addToProject(w.alice.id, 'a.pdf');
    await prismaOwner.$executeRaw`DELETE FROM lit_record WHERE id = ${f.id}`;
    expect(await prismaOwner.record.findUnique({ where: { id: f.id } })).toBeNull();
    expect(await fileRows(w.alice.id)).toEqual(['INSERT:a.pdf:']);
  });
});

describe('zip selection', () => {
  it('keeps only requested files the user may see in the tab, in its order', async () => {
    const own = await addToProject(w.alice.id, 'p.pdf');
    const att = await attach(w.alice.id, w.r1.id, 'r1.pdf');
    await link(w.r2.id);
    // alice reads R2 through the project, not bob's file on it
    const hidden = await attach(w.bob.id, w.r2.id, 'r2.pdf');
    const trashed = await addToProject(w.alice.id, 't.pdf');
    await runAs(w.alice.id, () => deactivateFile(trashed.id));
    const got = await runAs(w.alice.id, () =>
      projectZipSelection(w.project.id, [att.id, hidden.id, trashed.id, own.id, 'nope']),
    );
    expect(got.map((f) => f.name)).toEqual(['p.pdf', 'r1.pdf']);
    await expect(
      runAs(w.bob.id, () => projectZipSelection(w.project.id, [own.id])),
    ).rejects.toBeInstanceOf(FileNotFoundError);
  });

  it('refuses too many files or too many bytes before reading any blob', async () => {
    const ids = Array.from({ length: MAX_ZIP_FILES + 1 }, (_, i) => `id${i}`);
    await expect(runAs(w.alice.id, () => projectZipSelection(w.project.id, ids))).rejects.toEqual(
      new ZipTooLargeError('files'),
    );
    const a = await addToProject(w.alice.id, 'a.pdf');
    const b = await addToProject(w.alice.id, 'b.pdf');
    for (const f of [a, b])
      await prismaOwner.record.update({
        where: { id: f.id },
        data: { text: serializeFileMeta({ size: MAX_ZIP_BYTES / 2 + 1 }) },
      });
    await expect(
      runAs(w.alice.id, () => projectZipSelection(w.project.id, [a.id, b.id])),
    ).rejects.toEqual(new ZipTooLargeError('bytes'));
    expect(await runAs(w.alice.id, () => projectZipSelection(w.project.id, [a.id]))).toHaveLength(
      1,
    );
  });
});
