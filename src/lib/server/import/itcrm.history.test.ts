/**
 * LIT-35 step 20: the history import on a real Postgres (the server project's test database),
 * synthetic rows plus the itcrm dev fixture when it is next to this checkout.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runAs } from '$lib/server/db/context';
import { listProjectHistory, listRecordHistory } from '$lib/server/repos/history';
import {
  ImportFailedError,
  importEntities,
  type TableResult,
} from '../../../../scripts/import-itcrm/importEntities';
import {
  importHistory,
  type HistoryOptions,
  type HistoryResult,
} from '../../../../scripts/import-itcrm/importHistory';
import { planImport } from '../../../../scripts/import-itcrm/plan';
import { openSource } from '../../../../scripts/import-itcrm/reader';
import { loadSource, type ItcrmSource } from '../../../../scripts/import-itcrm/source';
import { connectTarget, readTargetSnapshot } from '../../../../scripts/import-itcrm/target';
import { base, data, diff, php, user } from '../../../../scripts/import-itcrm/testSource';

const db = connectTarget(process.env.DATABASE_URL as string);
afterAll(() => db.$disconnect());

const KEY1 = '2024-01-02 12:00:00'; // Riga winter time: 10:00:00Z
const KEY2 = '2024-01-03 12:00:00';
const KEY3 = '2024-01-04 12:00:00';

async function runAll(
  src: ItcrmSource,
  hook?: HistoryOptions['onBatch'],
): Promise<{ done: TableResult[]; history: HistoryResult }> {
  const plan = planImport(src, await readTargetSnapshot(db), { admin: 'admin' });
  const done = await importEntities(db, src, plan, { admin: 'admin' });
  const history = await importHistory(db, src, plan, { done, onBatch: hook });
  return { done, history };
}

/**
 * Record 1 (owned by Bob now) was Admin's until KEY2; record 2 has no owner and moved from
 * project P1 to P2; project P1 was renamed.
 */
function synthetic(): ItcrmSource {
  const order = base().orders[0];
  return base({
    users: [user(1, 'Admin'), user(2, 'Bob')],
    orders: [
      {
        ...order,
        description: 'First v2',
        changes: php({ [KEY2]: { Description: diff('First', 'First v2'), User: '1 Admin' } }),
      },
      { ...order, id: 2, code: 'P2' },
    ],
    data: [
      data(1, {
        textOrder: 'T2',
        personId: 2,
        changes: php({
          [KEY3]: { TextOrder: diff('T1', 'T2'), User: '2 Bob' },
          [KEY2]: { IDPerson: diff('admin', 'bob'), User: '1 Admin' },
          [KEY1]: { TextOrder: diff('T0', 'T1'), User: '1 Admin' },
        }),
      }),
      data(2, {
        orderId: 2,
        changes: php({ [KEY1]: { IDOrder: diff('P1', 'P2'), User: '1 Admin' } }),
      }),
      // A template: its history is not imported.
      data(3, { status: 10, changes: php({ [KEY1]: { Note: diff('a', 'b') } }) }),
    ],
  });
}

const triggerStates = () =>
  db.$queryRaw<{ tgname: string; enabled: string }[]>`
    SELECT t.tgname, t.tgenabled::text AS enabled FROM pg_trigger t
    WHERE t.tgname IN ('lit_record_history', 'lit_project_record_history', 'lit_project_history')
    ORDER BY t.tgname`;

const expectTriggersOn = async () => {
  const states = await triggerStates();
  expect(states).toHaveLength(3);
  for (const s of states) expect(s.enabled).toBe('O');
};

const recordId = async (itcrmId: number) =>
  (
    await db.record.findFirstOrThrow({
      where: { references: { has: `itcrm:Data:${itcrmId}` } },
      select: { id: true },
    })
  ).id;

beforeEach(async () => {
  await db.$executeRaw`SELECT lit_seed_system_types()`;
});

describe('importHistory on synthetic rows', () => {
  it('writes the rows with their original time, actor and owner, and nothing else', async () => {
    const { history } = await runAll(synthetic());
    expect(history.created).toBe(6);
    expect(history.alreadyThere).toBe(0);
    expect(history.byTable).toEqual({ lit_record: 3, lit_project_record: 2, lit_project: 1 });
    expect(history.plan.stats.notImported).toBe(1);
    // The entity import is not captured and the capture triggers did not fire for these rows.
    expect(await db.history.count()).toBe(6);

    const admin = await db.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const bob = await db.user.findUniqueOrThrow({ where: { username: 'bob' } });
    const r1 = await recordId(1);
    const rows = await db.history.findMany({
      where: { tableName: 'lit_record', entityId: r1 },
      orderBy: { id: 'asc' },
    });
    expect(rows.map((r) => r.createdAt.toISOString())).toEqual([
      '2024-01-02T10:00:00.000Z',
      '2024-01-03T10:00:00.000Z',
      '2024-01-04T10:00:00.000Z',
    ]);
    expect(rows.map((r) => r.actorId)).toEqual([admin.id, admin.id, bob.id]);
    expect(rows.map((r) => r.action)).toEqual(['UPDATE', 'UPDATE', 'UPDATE']);
    expect(rows.map((r) => r.changed)).toEqual([['title'], ['ownerId'], ['title']]);
    expect(rows.map((r) => (r.data as Record<string, unknown>).ownerId)).toEqual([
      admin.id,
      bob.id,
      bob.id,
    ]);

    const links = await db.history.findMany({
      where: { tableName: 'lit_project_record', entityId: await recordId(2) },
      orderBy: { id: 'asc' },
    });
    expect(links.map((l) => l.action)).toEqual(['DELETE', 'INSERT']);
    expect(links.map((l) => l.changed)).toEqual([[], []]);
    await expectTriggersOn();
  });

  it('shows the record history through the door, and hides the period someone else owned', async () => {
    await runAll(synthetic());
    const bob = await db.user.findUniqueOrThrow({ where: { username: 'bob' } });
    const admin = await db.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const r1 = await recordId(1);

    const page = await runAs(bob.id, () => listRecordHistory(r1));
    // Newest first; the KEY1 period (owned by Admin) is not Bob's to see.
    expect(page.entries.map((e) => [e.at, e.actorName, e.changed])).toEqual([
      ['2024-01-04T10:00:00.000Z', bob.name, ['title']],
      ['2024-01-03T10:00:00.000Z', admin.name, ['ownerId']],
    ]);
    expect(page.entries[0].values).toEqual({ title: 'T2' });
    // Bob's record is nobody else's, admin included.
    expect((await runAs(admin.id, () => listRecordHistory(r1))).entries).toEqual([]);

    const r2 = await recordId(2);
    const moved = await runAs(admin.id, () => listRecordHistory(r2));
    expect(moved.entries.map((e) => [e.kind, e.action, e.projectCode, e.actorName])).toEqual([
      ['link', 'INSERT', 'P2', admin.name],
      ['link', 'DELETE', 'P1', admin.name],
    ]);
  });

  it('shows the project history', async () => {
    await runAll(synthetic());
    const admin = await db.user.findUniqueOrThrow({ where: { username: 'admin' } });
    const project = await db.project.findUniqueOrThrow({ where: { code: 'P1' } });
    const page = await runAs(admin.id, () => listProjectHistory(project.id));
    expect(page.entries.map((e) => [e.at, e.changed, e.values, e.actorName])).toEqual([
      ['2024-01-03T10:00:00.000Z', ['description'], { description: 'First v2' }, admin.name],
    ]);
  });

  it('creates nothing on a second run', async () => {
    const src = synthetic();
    await runAll(src);
    const second = await runAll(src);
    expect(second.history.created).toBe(0);
    expect(second.history.alreadyThere).toBe(6);
    expect(await db.history.count()).toBe(6);
    await expectTriggersOn();
  });

  it('writes only the missing rows when a run is repeated after a new entry', async () => {
    const src = synthetic();
    await runAll(src);
    const more = synthetic();
    more.orders[1] = {
      ...more.orders[1],
      changes: php({ [KEY3]: { Code: diff('P2', 'P2b'), User: '2 Bob' } }),
    };
    const second = await runAll(more);
    expect(second.history.created).toBe(1);
    expect(second.history.byTable.lit_project).toBe(1);
  });

  it('rolls everything back on a failure and leaves the triggers enabled', async () => {
    const src = synthetic();
    const plan = planImport(src, await readTargetSnapshot(db), { admin: 'admin' });
    const done = await importEntities(db, src, plan, { admin: 'admin' });
    await expect(
      importHistory(db, src, plan, {
        done,
        onBatch: (ops) => {
          // After the DISABLEs and the inserts, before the ENABLEs: the transaction fails.
          ops.splice(ops.length - 3, 0, db.$executeRaw`SELECT 1 / 0`);
        },
      }),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof ImportFailedError &&
        e.table === 'History' &&
        e.done.map((r) => r.table).join() === 'Users,Types,Orders,Data,Filters',
    );
    expect(await db.history.count()).toBe(0);
    await expectTriggersOn();
    // The run can simply be repeated.
    const again = await importHistory(db, src, plan, { done });
    expect(again.created).toBe(6);
    await expectTriggersOn();
  });

  it('fails when a capture trigger is left disabled', async () => {
    const src = synthetic();
    const plan = planImport(src, await readTargetSnapshot(db), { admin: 'admin' });
    const done = await importEntities(db, src, plan, { admin: 'admin' });
    try {
      await expect(
        importHistory(db, src, plan, {
          done,
          // Drop the three ENABLE statements: the transaction commits with the triggers off.
          onBatch: (ops) => {
            ops.splice(ops.length - 3, 3);
          },
        }),
      ).rejects.toThrow(/not enabled/);
    } finally {
      for (const [table, trigger] of [
        ['lit_record', 'lit_record_history'],
        ['lit_project_record', 'lit_project_record_history'],
        ['lit_project', 'lit_project_history'],
      ])
        await db.$executeRawUnsafe(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`);
    }
  });
});

const FIXTURE = process.env.ITCRM_FIXTURE_DIR ?? join(homedir(), 'projects/itcrm/docker');
const present = existsSync(join(FIXTURE, 'schema.sql')) && existsSync(join(FIXTURE, 'seed.sql'));

describe.skipIf(!present)('importHistory on the itcrm dev fixture', () => {
  it('turns the Orders #1 Changes into one project history row, once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'itcrm-history-'));
    try {
      const file = join(dir, 'itcrm.sqlite');
      const sqlite = new DatabaseSync(file);
      sqlite.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
      sqlite.exec(readFileSync(join(FIXTURE, 'seed.sql'), 'utf8'));
      sqlite.close();
      const reader = openSource(file);
      const src = await loadSource(reader);
      reader.close();

      const plan = planImport(src, await readTargetSnapshot(db), { admin: 'Alice' });
      const done = await importEntities(db, src, plan, { admin: 'Alice' });
      const first = await importHistory(db, src, plan, { done });
      expect(first.plan.anomalies).toEqual([]);
      expect(first.byTable).toMatchObject({ lit_project: 1 });

      const order = src.orders.find((o) => o.id === 1);
      const project = await db.project.findUniqueOrThrow({ where: { code: order?.code } });
      const rows = await db.history.findMany({ where: { tableName: 'lit_project' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entityId: project.id,
        action: 'UPDATE',
        changed: ['description'],
        actorId: null,
      });
      expect(rows[0].createdAt.toISOString()).toBe('2024-01-01T10:00:00.000Z');

      const alice = await db.user.findUniqueOrThrow({ where: { username: 'alice' } });
      const page = await runAs(alice.id, () => listProjectHistory(project.id));
      expect(page.entries).toMatchObject([
        { changed: ['description'], values: { description: 'Spring Gala v2' }, actorName: null },
      ]);

      const second = await importHistory(db, src, plan, { done });
      expect(second.created).toBe(0);
      await expectTriggersOn();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
