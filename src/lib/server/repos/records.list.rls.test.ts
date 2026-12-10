import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import {
  getRecordNeighbors,
  listRecords,
  listRecordTotals,
  type ListRecordsOptions,
} from './records';

// LIT-19 list query against the database, under RLS (see makeWorld for the base world):
//   memo   a second type whose layout writes `note` and `footNote` (text), never `title`
//   M1     memo by alice, note "Quarterly zebra report", footNote "signed", title "ghost"
//   M2     memo by alice, assigned to bob, note "zebra"
//   RO     note-type record created by alice, ownerId bob (a plain field: no access meaning),
//          title "zebra secret", sum 77
let w: World;
let memo: { id: string };
let m1: { id: string };
let m2: { id: string };
let ro: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  memo = await prismaOwner.type.create({
    data: {
      code: 'memo',
      layout: {
        fields: [
          { id: 'note', label: 'Note', kind: 'text', writeTo: 'note' },
          { id: 'foot', label: 'Foot', kind: 'text', writeTo: 'footNote' },
          { id: 'hours', label: 'Hours', kind: 'number', writeTo: 'hours' },
        ],
      },
    },
  });
  m1 = await prismaOwner.record.create({
    data: {
      typeId: memo.id,
      creatorId: w.alice.id,
      note: 'Quarterly zebra report',
      footNote: 'signed',
      title: 'ghost',
      hours: 5,
    },
  });
  m2 = await prismaOwner.record.create({
    data: { typeId: memo.id, creatorId: w.alice.id, assigneeId: w.bob.id, note: 'zebra' },
  });
  ro = await prismaOwner.record.create({
    data: {
      typeId: w.type.id,
      creatorId: w.alice.id,
      ownerId: w.bob.id,
      title: 'zebra secret',
      sum: 77,
    },
  });
});
afterEach(() => vi.unstubAllEnvs());

const ids = (uid: string, options: ListRecordsOptions) =>
  runAs(uid, async () => (await listRecords({ pageSize: 100, ...options })).rows.map((r) => r.id));
const range = (min: number | null, max: number | null) => ({ min, max });

describe('search', () => {
  it('matches a text column only where the type layout writes it', async () => {
    // "ghost" sits in M1's title, but memo's layout never writes title.
    expect(await ids(w.alice.id, { search: 'ghost' })).toEqual([]);
    expect(await ids(w.alice.id, { search: 'QUARTERLY' })).toEqual([m1.id]);
    // footNote is a layout text column like any other.
    expect(await ids(w.alice.id, { search: 'signed' })).toEqual([m1.id]);
    // note-type layout writes title: R1 matches by title.
    expect(await ids(w.alice.id, { search: 'r1' })).toEqual([w.r1.id]);
  });

  it('every word must match, each anywhere', async () => {
    expect((await ids(w.alice.id, { search: 'zebra' })).sort()).toEqual(
      [m1.id, m2.id, ro.id].sort(),
    );
    expect(await ids(w.alice.id, { search: 'zebra report' })).toEqual([m1.id]);
    expect(await ids(w.alice.id, { search: 'zebra nowhere' })).toEqual([]);
    // "memo" (type code) + "bob" (assignee username) narrow to M2.
    expect(await ids(w.alice.id, { search: 'memo bob' })).toEqual([m2.id]);
  });

  it('matches type code, project code, creator and assignee', async () => {
    expect((await ids(w.alice.id, { search: 'memo' })).sort()).toEqual([m1.id, m2.id].sort());
    // Project P links R1 only; "P" also matches inside other words, so pin with the type.
    expect(await ids(w.alice.id, { search: 'P', typeIds: [w.type.id] })).toContain(w.r1.id);
    // Creator by name ("ALICE"), assignee by username.
    expect(await ids(w.alice.id, { search: 'alice', typeIds: [memo.id] })).toHaveLength(2);
    expect(await ids(w.alice.id, { search: 'BOB', typeIds: [memo.id] })).toEqual([m2.id]);
  });

  it('respects RLS: a record the user cannot read never matches', async () => {
    expect(await ids(w.bob.id, { search: 'r1' })).toEqual([]);
    expect(await ids(w.bob.id, { search: 'r2' })).toEqual([w.r2.id]);
    expect(await ids(w.dora.id, { search: 'r2' })).toEqual([w.r2.id]);
    expect(await ids(w.dora.id, { search: 'zebra' })).toEqual([]);
  });
});

describe('ownerId is a plain field', () => {
  it('matches for the record’s normal readers, never for the owner alone', async () => {
    for (const uid of [w.alice.id, w.admin.id]) {
      expect(await ids(uid, { search: 'secret' })).toEqual([ro.id]);
      expect(await ids(uid, { id: ro.id })).toEqual([ro.id]);
      expect(await ids(uid, { amounts: { sum: range(77, 77) } })).toEqual([ro.id]);
      expect(await ids(uid, { creatorId: w.alice.id, typeIds: [w.type.id] })).toContain(ro.id);
    }
    for (const uid of [w.bob.id, w.dora.id]) {
      expect(await ids(uid, { search: 'secret' })).toEqual([]);
      expect(await ids(uid, { amounts: { sum: range(77, 77) } })).toEqual([]);
    }
  });

  it('counts in the total for its normal readers', async () => {
    const total = (uid: string) =>
      runAs(uid, async () => (await listRecords({ search: 'zebra' })).total);
    expect(await total(w.alice.id)).toBe(3);
    expect(await total(w.admin.id)).toBe(3);
    // bob: M2 (assignee) only; owning RO gives him nothing.
    expect(await total(w.bob.id)).toBe(1);
  });
});

describe('amount filters', () => {
  it('filter on min, max and exact through the amounts door', async () => {
    expect(await ids(w.alice.id, { amounts: { sum: range(90, null) } })).toEqual([w.r1.id]);
    expect(
      await ids(w.admin.id, { amounts: { sum: range(null, 60) } }).then((r) => r.sort()),
    ).toEqual([w.r2.id, w.rh.id].sort());
    expect(await ids(w.admin.id, { amounts: { total: range(55, 55) } })).toEqual([w.r2.id]);
    expect(await ids(w.alice.id, { amounts: { hours: range(3, 10) } })).toEqual([m1.id]);
    // Every amount filter must hold.
    expect(
      await ids(w.admin.id, { amounts: { sum: range(100, 100), total: range(null, 100) } }),
    ).toEqual([]);
  });

  it('a masked amount never matches: no amount oracle', async () => {
    // dora reads R2 through a grant that hides amounts.
    expect(await ids(w.dora.id, {})).toEqual([w.r2.id]);
    for (const r of [range(50, 50), range(null, 1000), range(0, null)]) {
      expect(await ids(w.dora.id, { amounts: { sum: r } })).toEqual([]);
    }
    expect(await ids(w.dora.id, { amounts: { total: range(55, 55) } })).toEqual([]);
    // bob, the creator, reads the amount and matches.
    expect(await ids(w.bob.id, { amounts: { sum: range(50, 50) } })).toEqual([w.r2.id]);
  });

  it('combines with other filters', async () => {
    expect(await ids(w.alice.id, { search: 'quarterly', amounts: { hours: range(5, 5) } })).toEqual(
      [m1.id],
    );
    expect(await ids(w.alice.id, { search: 'zebra', amounts: { hours: range(6, null) } })).toEqual(
      [],
    );
  });
});

describe('totals (LIT-22)', () => {
  const totals = (uid: string, options: ListRecordsOptions) =>
    runAs(uid, () => listRecordTotals(options));

  // An independent SUM: the raw columns, read as the owner, over the list's own rows
  // whose amounts the user may see.
  async function independent(uid: string, options: ListRecordsOptions) {
    const rows = await runAs(
      uid,
      async () => (await listRecords({ ...options, page: 1, pageSize: 1000 })).rows,
    );
    const visible = rows.filter((r) => !r.amountsMasked).map((r) => r.id);
    const [sums] = await prismaOwner.$queryRaw<
      { sum: unknown; hours: unknown; total: unknown }[]
    >`SELECT COALESCE(SUM("sum"), 0) AS "sum", COALESCE(SUM("hours"), 0) AS "hours",
             COALESCE(SUM("total"), 0) AS "total"
      FROM "lit_record" WHERE "id" = ANY(${visible}::text[])`;
    return {
      count: rows.length,
      sum: Number(sums.sum),
      hours: Number(sums.hours),
      total: Number(sums.total),
      masked: rows.length - visible.length,
    };
  }

  it('equal an independent SUM over the whole filtered set, not one page', async () => {
    for (const uid of [w.admin.id, w.alice.id, w.bob.id, w.dora.id]) {
      for (const options of [{}, { search: 'zebra' }, { typeIds: [memo.id] }, { pageSize: 1 }]) {
        const got = await totals(uid, options);
        expect(got).toMatchObject(await independent(uid, options));
        expect(got.partial).toBe(got.masked > 0);
      }
    }
    // One page of one row, yet the totals count every match.
    const t = await totals(w.alice.id, { pageSize: 1, page: 1 });
    expect(t.count).toBeGreaterThan(1);
  });

  it('follow the filters', async () => {
    expect(await totals(w.alice.id, { amounts: { sum: range(100, 100) } })).toEqual({
      count: 1,
      sum: 100,
      hours: 2,
      total: 120,
      masked: 0,
      partial: false,
    });
    expect(await totals(w.alice.id, { search: 'nowhere at all' })).toEqual({
      count: 0,
      sum: 0,
      hours: 0,
      total: 0,
      masked: 0,
      partial: false,
    });
    expect(await totals(w.admin.id, { typeIds: [memo.id] })).toMatchObject({
      count: 2,
      hours: 5,
      sum: 0,
    });
  });

  it('leave masked amounts out and flag the totals partial', async () => {
    // dora reads R2 (sum 50, total 55) through a grant that hides its amounts.
    expect(await totals(w.dora.id, {})).toEqual({
      count: 1,
      sum: 0,
      hours: 0,
      total: 0,
      masked: 1,
      partial: true,
    });
    // bob, the creator, sees them.
    expect(await totals(w.bob.id, { search: 'r2' })).toMatchObject({
      count: 1,
      sum: 50,
      total: 55,
      partial: false,
    });
  });

  it('count a record with ownerId for its normal readers only', async () => {
    // RO (sum 77): alice created it, bob is its ownerId (a plain field).
    for (const uid of [w.alice.id, w.admin.id]) {
      expect(await totals(uid, { search: 'secret' })).toMatchObject({ count: 1, sum: 77 });
      expect(await totals(uid, { amounts: { sum: range(77, 77) } })).toMatchObject({ count: 1 });
    }
    for (const uid of [w.bob.id, w.dora.id]) {
      expect(await totals(uid, { search: 'secret' })).toMatchObject({ count: 0, sum: 0 });
    }
  });
});

describe('text filters', () => {
  it('contains on one known column, case-insensitive', async () => {
    expect(await ids(w.alice.id, { text: { footNote: 'SIGN' } })).toEqual([m1.id]);
    expect((await ids(w.alice.id, { text: { note: 'zebra' } })).sort()).toEqual(
      [m1.id, m2.id].sort(),
    );
    expect(await ids(w.alice.id, { text: { title: 'secret' } })).toEqual([ro.id]);
  });
});

describe('getRecordNeighbors', () => {
  // Fixed creation times so order is deterministic: A oldest ... D newest, all alice's.
  let a: { id: string };
  let b: { id: string };
  let c: { id: string };
  let d: { id: string };
  let unreadable: { id: string };
  beforeEach(async () => {
    const at = (n: number) => new Date(Date.UTC(2030, 0, n));
    const mk = (title: string, n: number, extra: Record<string, unknown> = {}) =>
      prismaOwner.record.create({
        data: { typeId: w.type.id, creatorId: w.alice.id, title, createdAt: at(n), ...extra },
      });
    a = await mk('nb A', 1);
    b = await mk('nb B', 2);
    // bob's, between B and C (its ownerId alice gives her nothing): alice never steps onto it.
    unreadable = await mk('nb hidden', 3, { creatorId: w.bob.id, ownerId: w.alice.id });
    c = await mk('nb C', 4);
    d = await mk('nb D', 5);
  });
  const nb = (uid: string, id: string, options: ListRecordsOptions) =>
    runAs(uid, () => getRecordNeighbors(id, options));

  it('follows the list order (desc: prev is newer) and skips unreadable records', async () => {
    const options: ListRecordsOptions = { search: 'nb' };
    expect(await ids(w.alice.id, options)).toEqual([d.id, c.id, b.id, a.id]);
    expect(await nb(w.alice.id, c.id, options)).toEqual({ prevId: d.id, nextId: b.id });
    expect(await nb(w.alice.id, b.id, options)).toEqual({ prevId: c.id, nextId: a.id });
    expect(await nb(w.alice.id, d.id, options)).toEqual({ prevId: null, nextId: c.id });
    expect(await nb(w.alice.id, a.id, options)).toEqual({ prevId: b.id, nextId: null });
  });

  it('asc order flips prev and next', async () => {
    const options: ListRecordsOptions = { search: 'nb', sortDir: 'asc' };
    expect(await nb(w.alice.id, b.id, options)).toEqual({ prevId: a.id, nextId: c.id });
  });

  it('uses the same filters as the list', async () => {
    const options: ListRecordsOptions = { search: 'nb', text: { title: 'nb A' } };
    expect(await nb(w.alice.id, a.id, options)).toEqual({ prevId: null, nextId: null });
    // A record outside the filtered list still gets neighbours from the filtered set.
    expect(await nb(w.alice.id, w.r1.id, { search: 'nb' })).toEqual({
      prevId: a.id,
      nextId: null,
    });
  });

  it('is empty for a record the user cannot read', async () => {
    expect(await nb(w.bob.id, w.r1.id, {})).toEqual({ prevId: null, nextId: null });
    expect(await nb(w.alice.id, unreadable.id, {})).toEqual({ prevId: null, nextId: null });
  });
});

describe('sort by record date and page size (LIT-22)', () => {
  // Record dates with a tie (E, I) and two undated (G, H); creation order E F G H I.
  let e: { id: string };
  let f: { id: string };
  let g: { id: string };
  let h: { id: string };
  let i: { id: string };
  beforeEach(async () => {
    const at = (n: number) => new Date(Date.UTC(2031, 0, n));
    const mk = (title: string, n: number, date: Date | null) =>
      prismaOwner.record.create({
        data: { typeId: w.type.id, creatorId: w.alice.id, title, createdAt: at(n), date },
      });
    e = await mk('sd E', 1, new Date(Date.UTC(1778, 2, 1)));
    f = await mk('sd F', 2, new Date(Date.UTC(1778, 0, 1)));
    g = await mk('sd G', 3, null);
    h = await mk('sd H', 4, null);
    i = await mk('sd I', 5, new Date(Date.UTC(1778, 2, 1)));
    // bob's, dated between F and E (its ownerId alice gives her nothing): alice never sees it.
    await prismaOwner.record.create({
      data: {
        typeId: w.type.id,
        creatorId: w.bob.id,
        ownerId: w.alice.id,
        title: 'sd hidden',
        date: new Date(Date.UTC(1778, 1, 1)),
      },
    });
  });

  // Every record's prev/next must be its list neighbours.
  async function expectNeighboursFollow(order: string[], options: ListRecordsOptions) {
    for (const [k, id] of order.entries()) {
      expect(await runAs(w.alice.id, () => getRecordNeighbors(id, options))).toEqual({
        prevId: order[k - 1] ?? null,
        nextId: order[k + 1] ?? null,
      });
    }
  }

  it('desc by date: newest date first, ties by creation, undated last; neighbours follow', async () => {
    const options: ListRecordsOptions = { search: 'sd', sortBy: 'date', sortDir: 'desc' };
    const order = [i.id, e.id, f.id, h.id, g.id];
    expect(await ids(w.alice.id, options)).toEqual(order);
    await expectNeighboursFollow(order, options);
  });

  it('asc by date: oldest date first, undated still last; neighbours follow', async () => {
    const options: ListRecordsOptions = { search: 'sd', sortBy: 'date', sortDir: 'asc' };
    const order = [f.id, e.id, i.id, g.id, h.id];
    expect(await ids(w.alice.id, options)).toEqual(order);
    await expectNeighboursFollow(order, options);
  });

  it('createdAt stays the default order', async () => {
    expect(await ids(w.alice.id, { search: 'sd' })).toEqual([i.id, h.id, g.id, f.id, e.id]);
  });

  it('pages by the requested size in the chosen order', async () => {
    const page = (n: number) =>
      runAs(w.alice.id, () =>
        listRecords({ search: 'sd', sortBy: 'date', sortDir: 'desc', pageSize: 2, page: n }),
      );
    const [p1, p3] = [await page(1), await page(3)];
    expect(p1.rows.map((r) => r.id)).toEqual([i.id, e.id]);
    expect(p1).toMatchObject({ pageSize: 2, total: 5 });
    expect(p3.rows.map((r) => r.id)).toEqual([g.id]);
  });
});
