import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { listRecords } from '$lib/server/repos/records';
import type { ExportCell } from '$lib/records/export/columns';
import { ExportTooLargeError, prepareRecordExport, type RecordExport } from './recordExport';

// LIT-27 export source under RLS (see makeWorld): alice reads R1 (sum 100) and her hidden
// Rh is admin-only; bob reads R2; dora reads R2 through a grant that hides amounts.
// RO: a note record created by bob with ownerId alice: a plain field, it gives alice nothing.
const HEADERS = {
  type: 'Type',
  creator: 'Creator',
  assignee: 'Assignee',
  projects: 'Projects',
  createdAt: 'Created',
};

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.record.create({
    data: { typeId: w.type.id, creatorId: w.bob.id, ownerId: w.alice.id, title: 'RO', sum: 7 },
  });
});
afterEach(() => vi.unstubAllEnvs());

async function collect(exp: RecordExport): Promise<ExportCell[][]> {
  const out: ExportCell[][] = [];
  for await (const r of exp.rows()) out.push(r);
  return out;
}

const exportAs = (uid: string, typeIds: string[] = [], options = {}) =>
  runAs(uid, async () => {
    const exp = await prepareRecordExport({ typeIds, ...options }, HEADERS);
    return { exp, rows: await collect(exp) };
  });

describe('prepareRecordExport', () => {
  it('exports only readable records: hidden ones and an ownerId never add a record', async () => {
    const { exp, rows } = await exportAs(w.alice.id, [w.type.id]);
    expect(exp.header('withheld')).toEqual(['Title', 'Sum']);
    expect(rows).toEqual([['R1', 100]]);
    expect(exp.count).toBe(1);
    expect(exp.masked).toBe(0);
  });

  it("includes the creator's record for its creator", async () => {
    const { rows } = await exportAs(w.bob.id, [w.type.id]);
    expect(rows.map((r) => r[0]).sort()).toEqual(['R2', 'RO']);
  });

  it('exports masked amounts empty (never 0) and says so in the header', async () => {
    const { exp, rows } = await exportAs(w.dora.id, [w.type.id]);
    expect(rows).toEqual([['R2', null]]);
    expect(exp.masked).toBe(1);
    expect(exp.header('withheld')).toEqual(['Title', 'Sum (withheld)']);
  });

  it('a mixed export has the fixed columns and the same rows as the list', async () => {
    const memo = await prismaOwner.type.create({
      data: {
        code: 'memo',
        layout: { fields: [{ id: 't', label: 'Heading', kind: 'text', writeTo: 'title' }] },
      },
    });
    await prismaOwner.record.create({
      data: { typeId: memo.id, creatorId: w.alice.id, title: 'M1' },
    });
    const { exp, rows } = await exportAs(w.alice.id);
    expect(exp.header('withheld')).toEqual([
      'Heading',
      'Type',
      'Creator',
      'Assignee',
      'Projects',
      'Created',
    ]);
    const listed = await runAs(w.alice.id, async () =>
      (await listRecords({ pageSize: 100 })).rows.map((r) => r.title),
    );
    expect(rows.map((r) => r[0])).toEqual(listed);
    expect(rows.find((r) => r[0] === 'R1')?.slice(1, 5)).toEqual(['note', 'alice', null, 'P']);
  });

  it('pages through keyset batches in list order, for both sorts', async () => {
    for (let i = 0; i < 4; i++) {
      await prismaOwner.record.create({
        data: {
          typeId: w.type.id,
          creatorId: w.alice.id,
          title: `B${i}`,
          date: i % 2 ? new Date(Date.UTC(2026, 0, 10 - i)) : null,
        },
      });
    }
    for (const sortBy of ['createdAt', 'date'] as const) {
      for (const sortDir of ['asc', 'desc'] as const) {
        const options = { typeIds: [w.type.id], sortBy, sortDir };
        const exported = await runAs(w.alice.id, async () =>
          collect(await prepareRecordExport(options, HEADERS, { batchSize: 2 })),
        );
        const listed = await runAs(w.alice.id, async () =>
          (await listRecords({ ...options, pageSize: 100 })).rows.map((r) => r.title),
        );
        expect(exported.map((r) => r[0])).toEqual(listed);
        expect(exported).toHaveLength(5);
      }
    }
  });

  it('keeps the reader scoped when rows are consumed after the request context', async () => {
    const exp = await runAs(w.dora.id, () => prepareRecordExport({ typeIds: [] }, HEADERS));
    // Consumed outside runAs, as a streamed response body would be.
    const rows = await collect(exp);
    expect(rows.map((r) => r[0])).toEqual(['R2']);
  });

  it('refuses above the cap before streaming', async () => {
    await expect(
      runAs(w.bob.id, () => prepareRecordExport({ typeIds: [] }, HEADERS, { cap: 1 })),
    ).rejects.toBeInstanceOf(ExportTooLargeError);
  });
});
