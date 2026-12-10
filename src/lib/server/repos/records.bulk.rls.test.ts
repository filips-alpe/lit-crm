import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { listRecordHistory } from './history';
import {
  BulkInputError,
  bulkDeactivate,
  bulkEditField,
  bulkProject,
  bulkRestore,
  duplicateRecords,
} from './records.bulk';

// Alice writes R1 and Rh (creator); bob writes R2; dora only READs R2 (amounts hidden).
let w: World;
let r3: { id: string };
let p2: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  r3 = await prismaOwner.record.create({
    data: { typeId: w.type.id, title: 'R3', creatorId: w.alice.id, sum: 7 },
  });
  p2 = await prismaOwner.project.create({ data: { code: 'P2', creatorId: w.alice.id } });
});
afterEach(() => vi.unstubAllEnvs());

const sumOf = async (id: string) =>
  (
    await prismaOwner.$queryRaw<
      { sum: string | null }[]
    >`SELECT sum FROM lit_record WHERE id = ${id}`
  )[0]?.sum ?? null;
const titleOf = async (id: string) =>
  (await prismaOwner.record.findUnique({ where: { id }, select: { title: true } }))?.title;

describe('bulkEditField', () => {
  it('sets, prepends, appends and replaces per record, skipping what the user may not write', async () => {
    const result = await runAs(w.dora.id, () =>
      bulkEditField([w.r2.id, w.r1.id], 'title', { mode: 'set', value: 'X' }),
    );
    // dora reads R2 only: R2 is forbidden, R1 does not exist for her
    expect(result.ok).toEqual([]);
    expect(result.failed).toEqual([
      { id: w.r2.id, reason: 'forbidden' },
      { id: w.r1.id, reason: 'not_found' },
    ]);
    expect(await titleOf(w.r2.id)).toBe('R2');

    const ids = [w.r1.id, r3.id];
    await runAs(w.alice.id, () => bulkEditField(ids, 'title', { mode: 'prepend', value: '> ' }));
    expect(await titleOf(w.r1.id)).toBe('> R1');
    await runAs(w.alice.id, () => bulkEditField(ids, 'title', { mode: 'append', value: '!' }));
    expect(await titleOf(r3.id)).toBe('> R3!');
    const replaced = await runAs(w.alice.id, () =>
      bulkEditField(ids, 'title', { mode: 'replace', find: '> ', value: '' }),
    );
    expect(replaced.ok).toEqual(ids);
    expect(await titleOf(w.r1.id)).toBe('R1!');
    const set = await runAs(w.alice.id, () =>
      bulkEditField(ids, 'title', { mode: 'set', value: 'S' }),
    );
    expect(set).toEqual({ ok: ids, failed: [] });
  });

  it('reports a value the field schema rejects, per record, and changes nothing there', async () => {
    const long = 'x'.repeat(9_999);
    await prismaOwner.record.update({ where: { id: r3.id }, data: { title: 'a' } });
    // 'a' + 9 999 = 10 000 fits; 'R1' + 9 999 = 10 001 does not
    const result = await runAs(w.alice.id, () =>
      bulkEditField([w.r1.id, r3.id], 'title', { mode: 'append', value: long }),
    );
    expect(result.ok).toEqual([r3.id]);
    expect(result.failed).toEqual([{ id: w.r1.id, reason: 'validation' }]);
    expect(await titleOf(w.r1.id)).toBe('R1');
  });

  it('refuses a mixed-type selection and a field outside the layout', async () => {
    const other = await prismaOwner.type.create({
      data: {
        code: 'other',
        layout: { fields: [{ id: 'title', label: 'T', kind: 'text', writeTo: 'title' }] },
      },
    });
    const o = await prismaOwner.record.create({
      data: { typeId: other.id, title: 'O', creatorId: w.alice.id },
    });
    await expect(
      runAs(w.alice.id, () => bulkEditField([w.r1.id, o.id], 'title', { mode: 'set', value: 'x' })),
    ).rejects.toMatchObject({ code: 'mixedTypes' });
    await expect(
      runAs(w.alice.id, () => bulkEditField([w.r1.id], 'nope', { mode: 'set', value: 'x' })),
    ).rejects.toMatchObject({ code: 'unknownField' });
    await expect(
      runAs(w.alice.id, () => bulkEditField([w.r1.id], 'sum', { mode: 'set', value: '1' })),
    ).rejects.toMatchObject({ code: 'notTextField' });
    await expect(bulkEditField([], 'title', { mode: 'set', value: 'x' })).rejects.toBeInstanceOf(
      BulkInputError,
    );
  });

  it('records each change in its own record history', async () => {
    await runAs(w.alice.id, () =>
      bulkEditField([w.r1.id, r3.id], 'title', { mode: 'set', value: 'H' }),
    );
    for (const id of [w.r1.id, r3.id]) {
      const history = await runAs(w.alice.id, () => listRecordHistory(id));
      expect(JSON.stringify(history)).toContain('title');
    }
  });
});

describe('bulkProject', () => {
  it('adds and removes a project by the link rules', async () => {
    const add = await runAs(w.alice.id, () => bulkProject([w.r1.id, r3.id], p2.id, 'add'));
    expect(add).toEqual({ ok: [w.r1.id, r3.id], failed: [] });
    const links = await prismaOwner.projectRecord.count({ where: { projectId: p2.id } });
    expect(links).toBe(2);
    const remove = await runAs(w.alice.id, () => bulkProject([w.r1.id, r3.id], p2.id, 'remove'));
    expect(remove.ok).toEqual([w.r1.id, r3.id]);
    expect(await prismaOwner.projectRecord.count({ where: { projectId: p2.id } })).toBe(0);
  });

  it('refuses a project the user cannot see', async () => {
    // dora cannot see project P (nor its links): it does not exist for her
    await expect(
      runAs(w.dora.id, () => bulkProject([w.r2.id], w.project.id, 'remove')),
    ).rejects.toMatchObject({ code: 'projectNotFound' });
    // bob writes R2 but cannot see alice's project: it does not exist for him
    await expect(
      runAs(w.bob.id, () => bulkProject([w.r2.id], w.project.id, 'add')),
    ).rejects.toMatchObject({ code: 'projectNotFound' });
    await expect(
      runAs(w.alice.id, () => bulkProject([w.r1.id], 'missing', 'add')),
    ).rejects.toMatchObject({ code: 'projectNotFound' });
  });

  it('reports a project-rule breach as validation, leaving the record untouched', async () => {
    await prismaOwner.type.update({
      where: { id: w.type.id },
      data: {
        layout: {
          fields: [
            { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
            { id: 'sum', label: 'Sum', kind: 'number', writeTo: 'sum' },
          ],
          projects: 'exactlyOne',
        },
      },
    });
    const result = await runAs(w.alice.id, () => bulkProject([w.r1.id], w.project.id, 'remove'));
    expect(result.failed).toEqual([{ id: w.r1.id, reason: 'validation' }]);
    expect(await prismaOwner.projectRecord.count({ where: { recordId: w.r1.id } })).toBe(1);
  });
});

describe('bulkDeactivate / bulkRestore', () => {
  it('deactivates and restores what the user may write, reporting the rest', async () => {
    const off = await runAs(w.dora.id, () => bulkDeactivate([w.r2.id]));
    expect(off.failed).toEqual([{ id: w.r2.id, reason: 'forbidden' }]);
    const result = await runAs(w.alice.id, () => bulkDeactivate([w.r1.id, r3.id]));
    expect(result.ok).toEqual([w.r1.id, r3.id]);
    const status = (id: string) =>
      prismaOwner.record.findUnique({ where: { id }, select: { status: true } });
    expect((await status(w.r1.id))?.status).toBe('INACTIVE');
    const back = await runAs(w.alice.id, () => bulkRestore([w.r1.id, r3.id]));
    expect(back.ok).toEqual([w.r1.id, r3.id]);
    expect((await status(r3.id))?.status).toBe('ACTIVE');
  });
});

describe('duplicateRecords', () => {
  it('copies layout fields and project links into new records of the current user', async () => {
    const result = await runAs(w.alice.id, () => duplicateRecords([w.r1.id, r3.id]));
    expect(result.failed).toEqual([]);
    expect(result.created).toHaveLength(2);
    const copy = await prismaOwner.record.findUniqueOrThrow({
      where: { id: result.created[0].id },
      include: { projects: true },
    });
    expect(copy.title).toBe('R1');
    expect(Number(await sumOf(copy.id))).toBe(100);
    expect(copy.creatorId).toBe(w.alice.id);
    expect(copy.ownerId).toBeNull();
    expect(copy.projects.map((l) => l.projectId)).toEqual([w.project.id]);
    const source = await prismaOwner.record.findUniqueOrThrow({ where: { id: w.r1.id } });
    expect(copy.createdAt.getTime()).toBeGreaterThan(source.createdAt.getTime());
    // the copy starts a history of its own: one creation entry, none carried over
    const history = await runAs(w.alice.id, () => listRecordHistory(copy.id));
    expect(JSON.stringify(history)).not.toContain('R1!');
  });

  it('does not copy the owner, nor amounts a masked reader cannot see', async () => {
    await prismaOwner.record.update({ where: { id: r3.id }, data: { ownerId: w.alice.id } });
    const mine = await runAs(w.alice.id, () => duplicateRecords([r3.id]));
    const copy = await prismaOwner.record.findUniqueOrThrow({
      where: { id: mine.created[0].id },
    });
    expect(copy.ownerId).toBeNull();

    await prismaOwner.grant.create({
      data: { userId: w.dora.id, typeId: w.type.id, level: 'WRITE', hideAmounts: true },
    });
    const masked = await runAs(w.dora.id, () => duplicateRecords([w.r2.id]));
    expect(masked.failed).toEqual([]);
    const maskedCopy = await prismaOwner.record.findUniqueOrThrow({
      where: { id: masked.created[0].id },
    });
    expect(maskedCopy.title).toBe('R2');
    expect(await sumOf(masked.created[0].id)).toBeNull();
    expect(maskedCopy.creatorId).toBe(w.dora.id);
  });

  it('reports a record the user cannot read as not_found', async () => {
    const result = await runAs(w.bob.id, () => duplicateRecords([w.r1.id]));
    expect(result).toEqual({
      ok: [],
      failed: [{ id: w.r1.id, reason: 'not_found' }],
      created: [],
    });
  });
});
