import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { MAX_FILE_BYTES } from '$lib/files/limits';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { setFileStorageForTests } from '$lib/files/storage/index.server';
import sharp from 'sharp';
import {
  createFile,
  deactivateFile,
  FileNotFoundError,
  FileRefusedError,
  fileTypeId,
  getFile,
  listFiles,
  purgeFile,
  restoreFile,
  type CreateFileInput,
} from './files';
import { deactivateRecord, purgeRecord, RecordNotInactiveError } from './records';

// Files (LIT-31) are records of the built-in `file` type; the database decides who sees them
// (a file has its own permissions: admin, creator/assignee, grants, linked projects; access
// to the parent gives nothing). World: alice creates R1
// (in her project P); bob creates R2; dora reads R2 through a READ grant; Rh is hidden.

/** A temp-dir store that can run a hook inside `put` (to break the record write after it). */
class TestStorage extends LocalFileStorage {
  onPut: ((key: string) => Promise<void>) | null = null;
  readonly putKeys: string[] = [];
  override async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await super.put(key, body, contentType);
    this.putKeys.push(key);
    await this.onPut?.(key);
  }
  async has(key: string): Promise<boolean> {
    const blob = await this.get(key);
    await blob?.body.cancel();
    return blob !== null;
  }
}

let w: World;
let dir: string;
let store: TestStorage;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
  dir = await mkdtemp(join(tmpdir(), 'lit-files-'));
  store = new TestStorage(dir);
  setFileStorageForTests(store);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  setFileStorageForTests(null);
  await rm(dir, { recursive: true, force: true });
});

const pdf = (name = 'report.pdf', meta?: CreateFileInput['meta']): CreateFileInput => ({
  name,
  type: 'application/pdf',
  body: new TextEncoder().encode('%PDF-1.4 hello'),
  meta,
});
/** A real 4x3 PNG, so the upload gets a thumbnail. */
const png = async (name = 'photo.png'): Promise<CreateFileInput> => ({
  name,
  type: 'image/png',
  body: new Uint8Array(
    await sharp({ create: { width: 4, height: 3, channels: 3, background: '#c00' } })
      .png()
      .toBuffer(),
  ),
});
const attach = (uid: string, parentId: string, input = pdf()) =>
  runAs(uid, () => createFile({ parentId }, input));
const names = (uid: string, parentId: string) =>
  runAs(uid, async () => (await listFiles({ parentId })).map((f) => f.name));
const gatewaySees = async (uid: string, id: string) => {
  const [, , rows] = await prismaOwner.$transaction([
    prismaOwner.$executeRaw`SELECT set_config('app.user_id', ${uid}, true)`,
    prismaOwner.$executeRawUnsafe('SET LOCAL ROLE lit_gateway'),
    prismaOwner.$queryRaw<{ id: string }[]>`SELECT id FROM lit_record WHERE id = ${id}`,
  ]);
  return rows.length > 0;
};

describe('the built-in type', () => {
  it('is a seeded system type; a non-system type with that code is not used', async () => {
    const id = await runAs(w.alice.id, () => fileTypeId());
    expect(id).toBe('lit-type-file');
    await prismaOwner.type.update({ where: { code: 'file' }, data: { system: false } });
    await expect(runAs(w.alice.id, () => fileTypeId())).rejects.toThrow(/missing/);
  });
});

describe('attach to a record', () => {
  it('stores the blob, then a record: sanitised name, mime, key, metadata, creator', async () => {
    const f = await attach(w.alice.id, w.r1.id, pdf('../evil/Re:port?.pdf'));
    expect(f).toMatchObject({
      name: 'Re_port_.pdf',
      mime: 'application/pdf',
      parentId: w.r1.id,
      projectIds: [],
      status: 'ACTIVE',
      creatorId: w.alice.id,
      meta: { size: 14 },
    });
    expect(f.key && (await store.has(f.key))).toBe(true);
    const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({
      typeId: 'lit-type-file',
      unit: 'application/pdf',
      references: [`storage:${f.key}`],
      ownerId: null,
    });
    expect(await names(w.alice.id, w.r1.id)).toEqual(['Re_port_.pdf']);
  });

  it('an unreadable parent is not found and stores nothing', async () => {
    await expect(attach(w.bob.id, w.r1.id)).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(attach(w.alice.id, w.rh.id)).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(attach(w.alice.id, 'no-such-record')).rejects.toBeInstanceOf(FileNotFoundError);
    expect(store.putKeys).toEqual([]);
  });

  it('a read-only parent is forbidden and stores nothing', async () => {
    await expect(attach(w.dora.id, w.r2.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(store.putKeys).toEqual([]);
  });

  it('refuses empty, too large, disallowed types and a file as parent', async () => {
    const refused = async (input: CreateFileInput, parentId = w.r1.id) => {
      const e = await attach(w.alice.id, parentId, input).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(FileRefusedError);
      return (e as FileRefusedError).reason;
    };
    expect(await refused({ ...pdf(), body: new Uint8Array(0) })).toBe('empty');
    expect(await refused({ ...pdf(), body: new Uint8Array(MAX_FILE_BYTES + 1) })).toBe('too_large');
    expect(await refused({ ...pdf(), type: 'text/html' })).toBe('type');
    expect(store.putKeys).toEqual([]);
    const f = await attach(w.alice.id, w.r1.id);
    expect(await refused(pdf(), f.id)).toBe('parent_is_file');
  });

  it('a failed record write deletes the blobs it stored (body and thumbnail)', async () => {
    // The parent vanishes between the blob writes and the record write.
    store.onPut = async () => {
      await prismaOwner.record.deleteMany({ where: { id: w.r1.id } });
    };
    await expect(attach(w.alice.id, w.r1.id, await png('a.png'))).rejects.toThrow();
    expect(store.putKeys).toHaveLength(2);
    for (const key of store.putKeys) expect(await store.has(key)).toBe(false);
  });
});

describe('who sees a file: its own permissions, never the parent’s', () => {
  const sees = async (uid: string, id: string) =>
    runAs(uid, () => getFile(id)).then(
      () => true,
      (e: unknown) => {
        if (e instanceof FileNotFoundError) return false;
        throw e;
      },
    );

  it('its creator and an admin see it; a parent-only reader does not; the gateway never', async () => {
    const f2 = await attach(w.bob.id, w.r2.id, pdf('r2.pdf'));
    expect(await names(w.bob.id, w.r2.id)).toEqual(['r2.pdf']);
    expect(await names(w.admin.id, w.r2.id)).toEqual(['r2.pdf']);
    // dora reads R2 through a record grant: that gives her nothing on its file
    expect(await names(w.dora.id, w.r2.id)).toEqual([]);
    expect(await sees(w.dora.id, f2.id)).toBe(false);
    await expect(names(w.alice.id, w.r2.id)).rejects.toBeInstanceOf(FileNotFoundError);
    expect(await sees(w.alice.id, f2.id)).toBe(false);
    expect(await gatewaySees(w.bob.id, f2.id)).toBe(false);
    expect(await gatewaySees(w.bob.id, w.r2.id)).toBe(true);
  });

  it('its assignee sees it', async () => {
    const f = await attach(w.bob.id, w.r2.id);
    await prismaOwner.record.update({ where: { id: f.id }, data: { assigneeId: w.dora.id } });
    expect(await sees(w.dora.id, f.id)).toBe(true);
    expect(await names(w.dora.id, w.r2.id)).toHaveLength(1);
  });

  it('grants on the file itself count: by record, by person, by type; by the parent do not', async () => {
    const f = await attach(w.bob.id, w.r2.id);
    expect(await sees(w.alice.id, f.id)).toBe(false);
    const g = await prismaOwner.grant.create({
      data: { userId: w.alice.id, recordId: f.id, level: 'READ' },
    });
    expect(await sees(w.alice.id, f.id)).toBe(true);
    await prismaOwner.grant.delete({ where: { id: g.id } });
    const p = await prismaOwner.grant.create({
      data: { userId: w.alice.id, personId: w.bob.id, level: 'READ' },
    });
    expect(await sees(w.alice.id, f.id)).toBe(true);
    await prismaOwner.grant.delete({ where: { id: p.id } });
    await prismaOwner.grant.create({
      data: { userId: w.alice.id, typeId: await runAs(w.admin.id, fileTypeId), level: 'READ' },
    });
    expect(await sees(w.alice.id, f.id)).toBe(true);
  });

  it('a project it is linked to gives its readers the file, not the parent’s readers', async () => {
    const f = await attach(w.bob.id, w.r2.id);
    await prismaOwner.projectRecord.create({ data: { projectId: w.project.id, recordId: f.id } });
    // alice created P
    expect(await sees(w.alice.id, f.id)).toBe(true);
    // a project READ grant is enough
    expect(await sees(w.dora.id, f.id)).toBe(false);
    await prismaOwner.grant.create({
      data: { userId: w.dora.id, projectId: w.project.id, level: 'READ' },
    });
    expect(await sees(w.dora.id, f.id)).toBe(true);
  });

  it('an ownerId on the parent or the file changes nothing', async () => {
    const f = await attach(w.alice.id, w.r1.id);
    await prismaOwner.record.update({ where: { id: w.r1.id }, data: { ownerId: w.bob.id } });
    await prismaOwner.record.update({ where: { id: f.id }, data: { ownerId: w.bob.id } });
    for (const uid of [w.alice.id, w.admin.id]) {
      expect(await sees(uid, f.id)).toBe(true);
      expect(await names(uid, w.r1.id)).toHaveLength(1);
    }
    expect(await sees(w.bob.id, f.id)).toBe(false);
  });

  it('a hidden file is admin-only, its creator included', async () => {
    const f = await attach(w.bob.id, w.r2.id);
    await prismaOwner.record.update({ where: { id: f.id }, data: { hidden: true } });
    expect(await sees(w.bob.id, f.id)).toBe(false);
    expect(await sees(w.admin.id, f.id)).toBe(true);
  });

  it('a visible file under a hidden parent stays visible to the file’s own readers', async () => {
    const f = await attach(w.alice.id, w.r1.id);
    await prismaOwner.record.update({ where: { id: f.id }, data: { recordId: w.rh.id } });
    expect(await sees(w.alice.id, f.id)).toBe(true);
    expect(await sees(w.bob.id, f.id)).toBe(false);
  });

  it('attaching a file to a record, or moving it off one, needs write on that record', async () => {
    const typeId = await runAs(w.admin.id, fileTypeId);
    // bob cannot write R1: the database refuses a file row under it, even his own
    await expect(
      runAs(w.bob.id, () =>
        prisma.record.create({
          data: { typeId, creatorId: w.bob.id, recordId: w.r1.id, title: 'x.pdf' },
        }),
      ),
    ).rejects.toThrow(/write on its parent/);
    const f = await attach(w.bob.id, w.r2.id);
    await expect(
      runAs(w.bob.id, () =>
        prisma.record.update({ where: { id: f.id }, data: { recordId: w.r1.id } }),
      ),
    ).rejects.toThrow(/write on its parent/);
    // alice's file under R1, moved by the owner connection to bob's R2, then alice tries to
    // take it back: she may write the file but not R2
    const fa = await attach(w.alice.id, w.r1.id);
    await prismaOwner.record.update({ where: { id: fa.id }, data: { recordId: w.r2.id } });
    await expect(
      runAs(w.alice.id, () =>
        prisma.record.update({ where: { id: fa.id }, data: { recordId: w.r1.id } }),
      ),
    ).rejects.toThrow(/off its parent/);
    // renaming needs no write on the parent
    await runAs(w.alice.id, () =>
      prisma.record.update({ where: { id: fa.id }, data: { title: 'renamed.pdf' } }),
    );
  });
});

describe('project files', () => {
  it('live in the project (not among its records’ files); its readers see them', async () => {
    await attach(w.alice.id, w.r1.id, pdf('attached.pdf'));
    const pf = await runAs(w.alice.id, () =>
      createFile({ projectId: w.project.id }, pdf('brief.pdf')),
    );
    expect(pf).toMatchObject({ parentId: null, projectIds: [w.project.id] });
    const list = (uid: string) =>
      runAs(uid, async () => (await listFiles({ projectId: w.project.id })).map((f) => f.name));
    expect(await list(w.alice.id)).toEqual(['brief.pdf']);
    expect(await list(w.admin.id)).toEqual(['brief.pdf']);
    await expect(list(w.bob.id)).rejects.toBeInstanceOf(FileNotFoundError);
    expect(await gatewaySees(w.alice.id, pf.id)).toBe(false);
  });

  it('an unlinked project file is its creator’s and an admin’s only', async () => {
    const pf = await runAs(w.alice.id, () =>
      createFile({ projectId: w.project.id }, pdf('brief.pdf')),
    );
    await prismaOwner.grant.create({
      data: { userId: w.bob.id, projectId: w.project.id, level: 'READ' },
    });
    const sees = (uid: string) =>
      runAs(uid, () => getFile(pf.id)).then(
        () => true,
        () => false,
      );
    expect(await sees(w.bob.id)).toBe(true);
    await prismaOwner.projectRecord.deleteMany({ where: { recordId: pf.id } });
    expect(await sees(w.alice.id)).toBe(true);
    expect(await sees(w.admin.id)).toBe(true);
    expect(await sees(w.bob.id)).toBe(false);
  });

  it('someone who may read but not use the project cannot add to it; no blob is left', async () => {
    await prismaOwner.grant.create({
      data: { userId: w.bob.id, projectId: w.project.id, level: 'READ' },
    });
    const canRead = await runAs(w.bob.id, () =>
      prisma.project.findUnique({ where: { id: w.project.id }, select: { id: true } }),
    );
    expect(canRead).not.toBeNull();
    await expect(
      runAs(w.bob.id, () => createFile({ projectId: w.project.id }, pdf())),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(store.putKeys).toHaveLength(1);
    expect(await store.has(store.putKeys[0])).toBe(false);
  });
});

describe('trash, restore, purge', () => {
  it('deactivate hides from the default list; restore brings it back; needs WRITE', async () => {
    const f = await attach(w.bob.id, w.r2.id);
    // dora may read the file (a READ grant on it), not write it
    await prismaOwner.grant.create({ data: { userId: w.dora.id, recordId: f.id, level: 'READ' } });
    await expect(runAs(w.dora.id, () => deactivateFile(f.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const off = await runAs(w.bob.id, () => deactivateFile(f.id, { expectedVersion: f.version }));
    expect(off.status).toBe('INACTIVE');
    expect(await names(w.bob.id, w.r2.id)).toEqual([]);
    const trash = await runAs(w.bob.id, () =>
      listFiles({ parentId: w.r2.id }, { status: 'INACTIVE' }),
    );
    expect(trash.map((t) => t.id)).toEqual([f.id]);
    expect((await runAs(w.bob.id, () => restoreFile(f.id))).status).toBe('ACTIVE');
    expect(await names(w.bob.id, w.r2.id)).toHaveLength(1);
  });

  it('purging a file needs it trashed first, then removes the record and its blob', async () => {
    const f = await attach(w.alice.id, w.r1.id);
    await expect(runAs(w.alice.id, () => purgeFile(f.id))).rejects.toBeInstanceOf(
      RecordNotInactiveError,
    );
    await runAs(w.alice.id, () => deactivateFile(f.id));
    await expect(runAs(w.bob.id, () => purgeFile(f.id))).rejects.toBeInstanceOf(FileNotFoundError);
    await runAs(w.alice.id, () => purgeFile(f.id));
    expect(await prismaOwner.record.findUnique({ where: { id: f.id } })).toBeNull();
    expect(await store.has(f.key ?? '')).toBe(false);
  });

  it('purging a parent removes its files and their blobs, hidden files and thumbnails included', async () => {
    const a = await attach(w.alice.id, w.r1.id, await png('a.png'));
    const thumbKey = a.meta?.thumbKey;
    expect(thumbKey).toBeTruthy();
    const b = await attach(w.alice.id, w.r1.id, pdf('b.pdf'));
    await prismaOwner.record.update({ where: { id: b.id }, data: { hidden: true } });
    const other = await attach(w.bob.id, w.r2.id);
    await runAs(w.alice.id, () => deactivateRecord(w.r1.id));
    await runAs(w.alice.id, () => purgeRecord(w.r1.id));
    expect(await prismaOwner.record.count({ where: { id: { in: [a.id, b.id] } } })).toBe(0);
    for (const key of [a.key, b.key, thumbKey]) expect(await store.has(key ?? '')).toBe(false);
    expect(await store.has(other.key ?? '')).toBe(true);
  });

  it('the blob door answers only someone who may write the record', async () => {
    await attach(w.bob.id, w.r2.id);
    const door = (uid: string) =>
      runAs(
        uid,
        () =>
          prisma.$queryRaw<{ references: string[] }[]>`
          SELECT "references" FROM lit_record_file_blobs(${w.r2.id})`,
      );
    expect(await door(w.bob.id)).toHaveLength(1);
    expect(await door(w.dora.id)).toEqual([]);
    expect(await door(w.alice.id)).toEqual([]);
  });
});
