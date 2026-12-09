import { describe, expect, it } from 'vitest';
import type { Layout } from '$lib/schemas/types';
import {
  hasAmountFilter,
  MAX_SEARCH_WORDS,
  recordListWhere,
  searchWords,
  typeColumnContext,
  type RecordWhereContext,
} from './listWhere';

const NOW = new Date('2026-12-09T12:00:00Z');

const ctx = (over: Partial<RecordWhereContext> = {}): RecordWhereContext => ({
  now: NOW,
  recipientTypes: { to: [], from: [] },
  searchTypesByColumn: {},
  amountMatchIds: null,
  ...over,
});

const NOT_SYSTEM = { type: { system: false } };
// The clauses besides the default "no system types" one, which every type-less filter carries.
const and = (where: Record<string, unknown>) =>
  ((where.AND ?? []) as Record<string, unknown>[]).filter(
    (c) => JSON.stringify(c) !== JSON.stringify(NOT_SYSTEM),
  );

const layout = (fields: { kind: string; writeTo: string }[]): Layout =>
  ({ fields: fields.map((f, i) => ({ id: `f${i}`, label: f.writeTo, ...f })) }) as Layout;

describe('typeColumnContext', () => {
  it('groups types by recipient column and by the text columns their layout writes', () => {
    const result = typeColumnContext([
      {
        id: 'letter',
        layout: layout([
          { kind: 'text', writeTo: 'to' },
          { kind: 'markdown', writeTo: 'description' },
          { kind: 'number', writeTo: 'sum' },
        ]),
      },
      { id: 'payment', layout: layout([{ kind: 'text', writeTo: 'from' }]) },
      { id: 'place', layout: layout([{ kind: 'location', writeTo: 'note' }]) },
      { id: 'broken', layout: null },
    ]);
    expect(result.recipientTypes).toEqual({ to: ['letter'], from: ['payment'] });
    // Only text/markdown fields are searchable: a location string in `note` is not.
    expect(result.searchTypesByColumn).toEqual({
      to: ['letter'],
      description: ['letter'],
      from: ['payment'],
    });
  });
});

describe('searchWords', () => {
  it('splits on whitespace and drops case-insensitive duplicates', () => {
    expect(searchWords('  Paris  treaty\tparis ')).toEqual(['Paris', 'treaty']);
    expect(searchWords(null)).toEqual([]);
    expect(searchWords('   ')).toEqual([]);
  });

  it('caps the number of words', () => {
    const many = Array.from({ length: 20 }, (_, i) => `w${i}`).join(' ');
    expect(searchWords(many)).toHaveLength(MAX_SEARCH_WORDS);
  });
});

describe('recordListWhere', () => {
  it('defaults to active records only', () => {
    expect(recordListWhere({}, ctx())).toEqual({ AND: [{ status: 'ACTIVE' }, NOT_SYSTEM] });
    expect(recordListWhere({ includeDeleted: true }, ctx())).toEqual({ AND: [NOT_SYSTEM] });
  });

  it('leaves out system types unless a type is chosen', () => {
    expect(recordListWhere({ includeDeleted: true, typeIds: [] }, ctx())).toEqual({
      AND: [NOT_SYSTEM],
    });
    expect(recordListWhere({ includeDeleted: true, typeIds: ['sf'] }, ctx())).toEqual({
      AND: [{ typeId: { in: ['sf'] } }],
    });
  });

  it('filters by type ids, id, projects, creator and assignee', () => {
    const where = recordListWhere(
      {
        includeDeleted: true,
        typeIds: ['t1', 't2'],
        id: 'r1',
        projectIds: ['p1'],
        creatorId: 'u1',
        assigneeId: 'u2',
      },
      ctx(),
    );
    expect(and(where)).toEqual([
      { typeId: { in: ['t1', 't2'] } },
      { id: 'r1' },
      { projects: { some: { projectId: { in: ['p1'] } } } },
      { creatorId: 'u1' },
      { assigneeId: 'u2' },
    ]);
  });

  it('scheduled keeps only records with a start', () => {
    const where = recordListWhere({ includeDeleted: true, scheduled: true }, ctx());
    expect(and(where)).toContainEqual({ start: { not: null } });
    expect(and(recordListWhere({ includeDeleted: true }, ctx()))).not.toContainEqual({
      start: { not: null },
    });
  });

  it('matches the correspondent in each type’s own recipient column, or nothing', () => {
    const match = { contains: 'hume', mode: 'insensitive' };
    const where = recordListWhere(
      { includeDeleted: true, correspondent: 'hume' },
      ctx({ recipientTypes: { to: ['letter'], from: ['payment'] } }),
    );
    expect(and(where)).toEqual([
      {
        OR: [
          { typeId: { in: ['letter'] }, to: match },
          { typeId: { in: ['payment'] }, from: match },
        ],
      },
    ]);
    expect(and(recordListWhere({ includeDeleted: true, correspondent: 'hume' }, ctx()))).toEqual([
      { id: '' },
    ]);
  });

  it('requires every search word, each in a layout text column, type, project or person', () => {
    const where = recordListWhere(
      { includeDeleted: true, search: 'paris treaty' },
      ctx({ searchTypesByColumn: { note: ['letter', 'memo'], footNote: ['memo'], title: [] } }),
    );
    const clauses = and(where);
    expect(clauses).toHaveLength(2);
    const paris = { contains: 'paris', mode: 'insensitive' };
    expect(clauses[0]).toEqual({
      OR: [
        { typeId: { in: ['letter', 'memo'] }, note: paris },
        { typeId: { in: ['memo'] }, footNote: paris },
        { type: { code: paris } },
        { projects: { some: { project: { code: paris } } } },
        { creator: { OR: [{ username: paris }, { name: paris }] } },
        { assignee: { OR: [{ username: paris }, { name: paris }] } },
      ],
    });
    expect(JSON.stringify(clauses[1])).toContain('"treaty"');
  });

  it('filters the chosen date basis by the period preset', () => {
    const range = { gte: new Date('2026-12-09T00:00:00Z'), lt: new Date('2026-12-10T00:00:00Z') };
    expect(and(recordListWhere({ includeDeleted: true, period: 'today' }, ctx()))).toEqual([
      { date: range },
    ]);
    expect(
      and(
        recordListWhere({ includeDeleted: true, period: 'today', dateBasis: 'createdAt' }, ctx()),
      ),
    ).toEqual([{ createdAt: range }]);
    expect(and(recordListWhere({ includeDeleted: true, period: 'all' }, ctx()))).toEqual([]);
  });

  it('filters text columns by contains, ignoring unknown columns', () => {
    const where = recordListWhere(
      { includeDeleted: true, text: { note: 'treaty', status: 'ACTIVE', footNote: '' } },
      ctx(),
    );
    expect(and(where)).toEqual([{ note: { contains: 'treaty', mode: 'insensitive' } }]);
  });

  it('filters amounts only through the ids the amounts door matched', () => {
    const filters = { includeDeleted: true, amounts: { sum: { min: 1, max: null } } };
    expect(hasAmountFilter(filters)).toBe(true);
    expect(hasAmountFilter({ amounts: {} })).toBe(false);
    expect(and(recordListWhere(filters, ctx({ amountMatchIds: ['r1', 'r2'] })))).toEqual([
      { id: { in: ['r1', 'r2'] } },
    ]);
    // No match (or a missing lookup) matches nothing, never everything.
    expect(and(recordListWhere(filters, ctx({ amountMatchIds: [] })))).toEqual([{ id: '' }]);
    expect(and(recordListWhere(filters, ctx()))).toEqual([{ id: '' }]);
    // The raw amount columns never appear in the WHERE.
    expect(JSON.stringify(recordListWhere(filters, ctx({ amountMatchIds: ['r1'] })))).not.toMatch(
      /"sum"/,
    );
  });

  it('combines filters with AND', () => {
    const where = recordListWhere(
      { typeIds: ['t1'], search: 'x', period: 'past', text: { title: 'y' } },
      ctx({ searchTypesByColumn: { title: ['t1'] } }),
    );
    expect(and(where)).toHaveLength(5);
  });
});
