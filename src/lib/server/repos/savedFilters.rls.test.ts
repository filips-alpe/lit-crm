import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { SAVED_FILTER_TYPE_CODE } from '$lib/records/savedFilters';
import { listRecords, listRecordTotals } from './records';
import {
  createSavedFilter,
  deleteSavedFilter,
  getSavedFilter,
  listSavedFilters,
  restoreSavedFilter,
  SavedFilterNameError,
  SavedFilterNotFoundError,
  SavedFilterTypeMissingError,
  savedFilterTypeId,
  updateSavedFilter,
} from './savedFilters';

// Saved filters (LIT-21) are records of the built-in `saved-filter` type: alice saves one;
// bob is an outsider until a group grant shares it; admin sees every record anyway.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  // The per-test TRUNCATE removes the type the migration created: seed it the same way.
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
});
afterEach(() => vi.unstubAllEnvs());

const names = async (uid: string, includeDeleted = false) =>
  runAs(uid, async () => (await listSavedFilters({ includeDeleted })).map((f) => f.name));
const save = (uid: string, name = 'Mine', query = '?q=franklin&page=4') =>
  runAs(uid, () => createSavedFilter({ name, query }));

describe('the built-in type', () => {
  it('is seeded by migration as a system type with name and query fields', async () => {
    const type = await prismaOwner.type.findUniqueOrThrow({
      where: { code: SAVED_FILTER_TYPE_CODE },
    });
    expect(type.system).toBe(true);
    expect(type.layout).toMatchObject({
      fields: [
        { id: 'name', kind: 'text', writeTo: 'title', required: true },
        { id: 'query', kind: 'text', writeTo: 'text' },
      ],
    });
    // Idempotent.
    await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
    expect(await prismaOwner.type.count({ where: { code: SAVED_FILTER_TYPE_CODE } })).toBe(1);
  });

  it('is never granted to the app role', async () => {
    await expect(
      runAs(w.admin.id, () => prisma.$executeRawUnsafe('SELECT lit_seed_system_types()')),
    ).rejects.toThrow(/permission denied/);
  });

  it('a non-system type with the same code is not used', async () => {
    await prismaOwner.type.update({
      where: { code: SAVED_FILTER_TYPE_CODE },
      data: { system: false },
    });
    await expect(runAs(w.alice.id, () => savedFilterTypeId())).rejects.toBeInstanceOf(
      SavedFilterTypeMissingError,
    );
  });
});

describe('save and read', () => {
  it('stores the name and the normalised query, created by the acting user', async () => {
    const f = await save(w.alice.id, '  Franklin letters ');
    expect(f).toMatchObject({ name: 'Franklin letters', query: 'q=franklin', status: 'ACTIVE' });
    expect(f.creatorId).toBe(w.alice.id);
    const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ title: 'Franklin letters', text: 'q=franklin' });
  });

  it('refuses a blank or too-long name', async () => {
    await expect(save(w.alice.id, '  ')).rejects.toBeInstanceOf(SavedFilterNameError);
    await expect(save(w.alice.id, 'x'.repeat(81))).rejects.toBeInstanceOf(SavedFilterNameError);
  });

  it('lists by name and only saved filters', async () => {
    await save(w.alice.id, 'b');
    await save(w.alice.id, 'a');
    expect(await names(w.alice.id)).toEqual(['a', 'b']);
  });

  it('getSavedFilter ignores records of other types', async () => {
    expect(await runAs(w.alice.id, () => getSavedFilter(w.r1.id))).toBeNull();
    await expect(
      runAs(w.alice.id, () => updateSavedFilter(w.r1.id, { name: 'x' })),
    ).rejects.toBeInstanceOf(SavedFilterNotFoundError);
  });
});

describe('visibility (existing creator/grant rules)', () => {
  it('is private to its creator; admin sees it; nobody else', async () => {
    const f = await save(w.alice.id);
    expect(await names(w.alice.id)).toEqual(['Mine']);
    expect(await names(w.admin.id)).toEqual(['Mine']);
    expect(await names(w.bob.id)).toEqual([]);
    expect(await names(w.dora.id)).toEqual([]);
    expect(await runAs(w.bob.id, () => getSavedFilter(f.id))).toBeNull();
    await expect(
      runAs(w.bob.id, () => updateSavedFilter(f.id, { name: 'stolen' })),
    ).rejects.toBeInstanceOf(SavedFilterNotFoundError);
    await expect(runAs(w.bob.id, () => deleteSavedFilter(f.id))).rejects.toBeInstanceOf(
      SavedFilterNotFoundError,
    );
  });

  it('is shared with a group through a normal READ grant: members read, cannot edit', async () => {
    const f = await save(w.alice.id);
    const group = await prismaOwner.group.create({ data: { name: 'editors' } });
    await prismaOwner.groupMember.create({ data: { groupId: group.id, userId: w.bob.id } });
    await prismaOwner.grant.create({ data: { groupId: group.id, recordId: f.id, level: 'READ' } });

    expect(await names(w.bob.id)).toEqual(['Mine']);
    expect(await names(w.dora.id)).toEqual([]);
    await expect(
      runAs(w.bob.id, () => updateSavedFilter(f.id, { name: 'renamed' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(runAs(w.bob.id, () => deleteSavedFilter(f.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('a group WRITE grant lets members rename it', async () => {
    const f = await save(w.alice.id);
    const group = await prismaOwner.group.create({ data: { name: 'editors' } });
    await prismaOwner.groupMember.create({ data: { groupId: group.id, userId: w.bob.id } });
    await prismaOwner.grant.create({
      data: { groupId: group.id, recordId: f.id, level: 'WRITE' },
    });
    await runAs(w.bob.id, () => updateSavedFilter(f.id, { name: 'Shared' }));
    expect(await names(w.alice.id)).toEqual(['Shared']);
  });

  it('the owner rule applies unchanged: an owned saved filter is its owner’s alone', async () => {
    const f = await save(w.alice.id);
    await prismaOwner.record.update({ where: { id: f.id }, data: { ownerId: w.bob.id } });
    expect(await names(w.bob.id)).toEqual(['Mine']);
    expect(await names(w.alice.id)).toEqual([]);
    expect(await names(w.admin.id)).toEqual([]);
    await runAs(w.bob.id, () => updateSavedFilter(f.id, { name: 'Bobs' }));
    expect(await names(w.bob.id)).toEqual(['Bobs']);
  });
});

describe('rename, edit, delete, restore', () => {
  it('renames and replaces the query, version-guarded', async () => {
    const f = await save(w.alice.id);
    const renamed = await runAs(w.alice.id, () =>
      updateSavedFilter(
        f.id,
        { name: 'Renamed', query: 'project=p1&page=2' },
        {
          expectedVersion: f.version,
        },
      ),
    );
    expect(renamed).toMatchObject({ name: 'Renamed', query: 'project=p1' });
    await expect(
      runAs(w.alice.id, () => updateSavedFilter(f.id, { name: '' })),
    ).rejects.toBeInstanceOf(SavedFilterNameError);
  });

  it('soft deletes and restores', async () => {
    const f = await save(w.alice.id);
    const deleted = await runAs(w.alice.id, () => deleteSavedFilter(f.id));
    expect(deleted.status).toBe('INACTIVE');
    expect(await names(w.alice.id)).toEqual([]);
    expect(await names(w.alice.id, true)).toEqual(['Mine']);
    const restored = await runAs(w.alice.id, () => restoreSavedFilter(f.id));
    expect(restored.status).toBe('ACTIVE');
    expect(await names(w.alice.id)).toEqual(['Mine']);
  });
});

describe('the default /data list', () => {
  it('leaves saved filters out of the list and its totals; choosing the type lists them', async () => {
    const f = await save(w.alice.id);
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    const def = await runAs(w.alice.id, () => listRecords());
    expect(ids(def.rows)).not.toContain(f.id);
    expect(ids(def.rows)).toContain(w.r1.id);
    const totals = await runAs(w.alice.id, () => listRecordTotals());
    expect(totals.count).toBe(def.total);

    const typeId = await runAs(w.alice.id, () => savedFilterTypeId());
    const only = await runAs(w.alice.id, () => listRecords({ typeIds: [typeId] }));
    expect(ids(only.rows)).toEqual([f.id]);
  });
});
