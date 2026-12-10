/**
 * LIT-35 step 19: the entity import on a real Postgres (the server project's test database),
 * synthetic rows plus the itcrm dev fixture when it is next to this checkout.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { savedFilterQuery } from '$lib/records/savedFilters';
import {
  ImportFailedError,
  ImportRefusedError,
  importEntities,
  type ImportOptions,
  type TableResult,
} from '../../../../scripts/import-itcrm/importEntities';
import { ITCRM_LAYOUT } from '../../../../scripts/import-itcrm/mapping';
import { planImport } from '../../../../scripts/import-itcrm/plan';
import { openSource } from '../../../../scripts/import-itcrm/reader';
import { loadSource, type ItcrmSource } from '../../../../scripts/import-itcrm/source';
import { connectTarget, readTargetSnapshot } from '../../../../scripts/import-itcrm/target';
import { base, data, filter, user } from '../../../../scripts/import-itcrm/testSource';

const db = connectTarget(process.env.DATABASE_URL as string);
afterAll(() => db.$disconnect());

async function runImport(
  src: ItcrmSource,
  admin: string,
  hook?: ImportOptions['onBatch'],
): Promise<TableResult[]> {
  const plan = planImport(src, await readTargetSnapshot(db), { admin });
  return importEntities(db, src, plan, { admin, onBatch: hook });
}

const byTable = (rs: TableResult[], t: string) => rs.find((r) => r.table === t);

function synthetic(): ItcrmSource {
  return base({
    users: [
      user(1, 'Admin'),
      user(2, 'Anna', { status: 0, phone: ' 12 ', color: 'bad', name: '' }),
      user(3, 'Bob'),
    ],
    types: [
      { id: 1, code: 'WORK', description: 'Work', addDate: '2023-01-01', status: 1 },
      { id: 2, code: 'OLD', description: '', addDate: '2023-01-01', status: -1 },
    ],
    orders: [
      {
        id: 1,
        userId: 1,
        code: 'P1',
        description: 'First',
        color: '#123456',
        addDate: '2023-01-01 10:00:00',
        status: 1,
        changes: '',
      },
      {
        id: 2,
        userId: 0,
        code: 'P2',
        description: '',
        color: '',
        addDate: '2023-01-01',
        status: 0,
        changes: '',
      },
    ],
    data: [
      data(1, {
        textOrder: 'A',
        typeId: 1,
        orderId: 1,
        personId: 3,
        remindTo: 2,
        sum: 10.005,
        userId: 1,
      }),
      data(2, { typeId: 2, orderId: 0, status: 0, userId: 3, textOrder: 'hidden' }),
      data(3, { typeId: 1, orderId: 1, status: 10, textOrder: 'Tpl', personId: 3, sum: 5 }),
      data(4, { typeId: 99 }),
    ],
    filters: [
      filter(1, {
        name: 'Mine',
        typeIds: '1',
        orderIds: '1',
        operatorIds: '3',
        date: 5,
        search: 'x',
      }),
      filter(2, { name: 'Gone', status: -1 }),
    ],
  });
}

const count = {
  users: () => db.user.count(),
  types: () => db.type.count({ where: { system: false } }),
  projects: () => db.project.count(),
  records: () => db.record.count(),
};

beforeEach(async () => {
  await db.$executeRaw`SELECT lit_seed_system_types()`;
});

describe('importEntities on synthetic rows', () => {
  it('creates every table and maps the fields', async () => {
    const rs = await runImport(synthetic(), 'ADMIN');
    expect(byTable(rs, 'Users')).toMatchObject({ created: 3, updated: 0, skipped: 0 });
    expect(byTable(rs, 'Types')).toMatchObject({ created: 2, updated: 0 });
    expect(byTable(rs, 'Orders')).toMatchObject({ created: 2, updated: 0 });
    expect(byTable(rs, 'Data')).toMatchObject({ created: 3, updated: 0, skipped: 1 });
    expect(byTable(rs, 'Filters')).toMatchObject({ created: 2, updated: 0 });

    const users = Object.fromEntries((await db.user.findMany()).map((u) => [u.username, u]));
    expect(Object.keys(users).sort()).toEqual(['admin', 'anna', 'bob']);
    expect(users.admin.isAdmin).toBe(true);
    expect(users.bob.isAdmin).toBe(false);
    expect(users.anna).toMatchObject({
      status: 'INACTIVE',
      name: 'Anna',
      phone: '12',
      color: '#000000',
    });

    const work = await db.type.findUniqueOrThrow({ where: { code: 'WORK' } });
    expect(work.layout).toEqual(JSON.parse(JSON.stringify(ITCRM_LAYOUT)));
    expect(work).toMatchObject({ status: 'ACTIVE', description: 'Work', system: false });
    expect((await db.type.findUniqueOrThrow({ where: { code: 'OLD' } })).status).toBe('INACTIVE');
    expect(await db.project.findUniqueOrThrow({ where: { code: 'P1' } })).toMatchObject({
      status: 'ACTIVE',
      color: '#123456',
      creatorId: users.admin.id,
    });
    expect((await db.project.findUniqueOrThrow({ where: { code: 'P2' } })).status).toBe('INACTIVE');
    const p1 = await db.project.findUniqueOrThrow({ where: { code: 'P1' } });

    // An owner-only record: IDPerson -> ownerId; the reminder person is the assignee.
    const rec = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Data:1' } },
      include: { projects: true },
    });
    expect(rec).toMatchObject({
      title: 'A',
      status: 'ACTIVE',
      typeId: work.id,
      ownerId: users.bob.id,
      assigneeId: users.anna.id,
      creatorId: users.admin.id,
    });
    expect(Number(rec.sum)).toBe(10.01);
    expect(rec.projects.map((p) => p.projectId)).toEqual([p1.id]);

    const hidden = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Data:2' } },
      include: { projects: true },
    });
    expect(hidden.status).toBe('INACTIVE');
    expect(hidden.projects).toEqual([]);

    // Status 10 -> a record-template record, snapshot in text, amounts in its own columns.
    const tpl = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Data:3' } },
      include: { type: true, projects: true },
    });
    expect(tpl.type.code).toBe('record-template');
    expect(tpl).toMatchObject({ title: 'Tpl', status: 'ACTIVE', ownerId: null });
    expect(Number(tpl.sum)).toBe(5);
    expect(tpl.projects).toEqual([]);
    const snap = JSON.parse(tpl.text as string);
    expect(snap.typeId).toBe(work.id);
    expect(snap.projectIds).toEqual([p1.id]);
    expect(snap.fields.title).toBe('Tpl');
    expect(snap.fields).not.toHaveProperty('ownerId');

    // Saved filters: system type, owned by the admin, ids remapped, query round-trips.
    const f1 = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Filters:1' } },
      include: { type: true },
    });
    expect(f1.type.code).toBe('saved-filter');
    expect(f1).toMatchObject({ title: 'Mine', creatorId: users.admin.id, status: 'ACTIVE' });
    const q = new URLSearchParams(f1.text as string);
    expect(q.get('type')).toBe(work.id);
    expect(q.get('project')).toBe(p1.id);
    expect(q.get('creator')).toBe(users.bob.id);
    expect(q.get('period')).toBe('today');
    expect(savedFilterQuery(f1.text as string)).toBe(f1.text);
    expect(
      (await db.record.findFirstOrThrow({ where: { references: { has: 'itcrm:Filters:2' } } }))
        .status,
    ).toBe('INACTIVE');

    // Owner-connection writes are not captured in history.
    expect(await db.history.count()).toBe(0);
  });

  it('is idempotent: a second run creates nothing and adds no rows', async () => {
    await runImport(synthetic(), 'admin');
    const before = [
      await count.users(),
      await count.types(),
      await count.projects(),
      await count.records(),
      await db.projectRecord.count(),
    ];
    const rs = await runImport(synthetic(), 'admin');
    for (const r of rs) expect(r.created).toBe(0);
    expect(byTable(rs, 'Users')?.updated).toBe(3);
    expect(byTable(rs, 'Data')?.updated).toBe(3);
    expect(byTable(rs, 'Filters')?.updated).toBe(2);
    expect([
      await count.users(),
      await count.types(),
      await count.projects(),
      await count.records(),
      await db.projectRecord.count(),
    ]).toEqual(before);
  });

  it('re-run overwrites record fields, moves the project link, and keeps a reshaped layout', async () => {
    await runImport(synthetic(), 'admin');
    const reshaped = {
      fields: [{ id: 'mine', label: 'Mine', kind: 'text', writeTo: 'title' }],
    };
    await db.type.update({ where: { code: 'WORK' }, data: { layout: reshaped } });
    await db.type.update({ where: { code: 'OLD' }, data: { layout: { fields: [] } } });
    const src = synthetic();
    src.data[0] = { ...src.data[0], textOrder: 'A2', orderId: 2 };
    await runImport(src, 'admin');
    expect((await db.type.findUniqueOrThrow({ where: { code: 'WORK' } })).layout).toEqual(reshaped);
    const rec = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Data:1' } },
      include: { projects: { include: { project: true } } },
    });
    expect(rec.title).toBe('A2');
    expect(rec.projects.map((p) => p.project.code)).toEqual(['P2']);
  });

  it('never demotes an existing admin, and promotes an admin that exists only in the target', async () => {
    await db.user.createMany({
      data: [
        { username: 'bob', name: 'Bob', isAdmin: true },
        { username: 'root', name: 'Root' },
      ],
    });
    await runImport(synthetic(), 'root');
    const users = Object.fromEntries((await db.user.findMany()).map((u) => [u.username, u]));
    expect(users.bob.isAdmin).toBe(true);
    expect(users.root.isAdmin).toBe(true);
    expect(users.admin.isAdmin).toBe(false);
  });

  it('refuses without an admin that would exist, writing nothing', async () => {
    await expect(runImport(synthetic(), 'nobody')).rejects.toBeInstanceOf(ImportRefusedError);
    expect(await count.users()).toBe(0);
    expect(await count.records()).toBe(0);
  });

  it('rolls back only the failing table; earlier tables stay', async () => {
    await expect(
      runImport(synthetic(), 'admin', (table, ops) => {
        if (table === 'Data') ops.push(db.$executeRaw`SELECT 1 / 0`);
      }),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof ImportFailedError &&
        e.table === 'Data' &&
        e.done.map((r) => r.table).join() === 'Users,Types,Orders',
    );
    expect(await count.users()).toBe(3);
    expect(await count.types()).toBe(2);
    expect(await count.projects()).toBe(2);
    expect(await db.record.count({ where: { system: undefined, type: { system: false } } })).toBe(
      0,
    );
    expect(await count.records()).toBe(0);
    // The run can simply be repeated.
    const rs = await runImport(synthetic(), 'admin');
    expect(byTable(rs, 'Users')?.created).toBe(0);
    expect(byTable(rs, 'Data')?.created).toBe(3);
  });
});

const FIXTURE = process.env.ITCRM_FIXTURE_DIR ?? join(homedir(), 'projects/itcrm/docker');
const present = existsSync(join(FIXTURE, 'schema.sql')) && existsSync(join(FIXTURE, 'seed.sql'));

describe.skipIf(!present)('importEntities on the itcrm dev fixture', () => {
  it('imports the fixture and a second run creates nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'itcrm-import-'));
    try {
      const file = join(dir, 'itcrm.sqlite');
      const sqlite = new DatabaseSync(file);
      sqlite.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
      sqlite.exec(readFileSync(join(FIXTURE, 'seed.sql'), 'utf8'));
      sqlite.close();
      const reader = openSource(file);
      const src = await loadSource(reader);
      reader.close();

      const first = await runImport(src, 'Alice');
      expect(byTable(first, 'Users')).toMatchObject({ created: 6, skipped: 0 });
      expect(byTable(first, 'Orders')).toMatchObject({ created: 8, skipped: 0 });
      expect(byTable(first, 'Data')).toMatchObject({ created: 18, skipped: 0 });
      expect(byTable(first, 'Filters')?.created).toBe(src.filters.length);
      expect((await db.user.findUniqueOrThrow({ where: { username: 'alice' } })).isAdmin).toBe(
        true,
      );
      expect(await db.record.count({ where: { type: { code: 'record-template' } } })).toBe(
        src.data.filter((d) => d.status === 10).length,
      );

      const second = await runImport(src, 'Alice');
      for (const r of second) expect(r.created).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
