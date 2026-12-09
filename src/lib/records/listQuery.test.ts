import { describe, expect, it } from 'vitest';
import {
  listRecordsOptions,
  MAX_FILTER_IDS,
  parseRecordListQuery,
  projectRecordRows,
  recordListParams,
  TEXT_FILTER_COLUMNS,
  type RecordListQuery,
} from './listQuery';

const DEFAULTS: RecordListQuery = {
  page: 1,
  includeDeleted: false,
  sort: 'new',
  sortBy: 'createdAt',
  pageSize: 25,
  typeIds: [],
  correspondent: null,
  search: null,
  period: 'all',
  dateBasis: 'date',
  id: null,
  projectIds: [],
  creatorId: null,
  assigneeId: null,
  scheduled: false,
  text: {},
  amounts: {},
};

describe('parseRecordListQuery', () => {
  it('defaults to page 1, newest-first, no filters', () => {
    expect(parseRecordListQuery(new URL('http://x/data'))).toEqual(DEFAULTS);
  });

  it('reads page, deleted, sort, type and correspondent off the query string', () => {
    const url = new URL(
      'http://x/data?page=3&deleted=1&sort=old&type=abc123&correspondent=%20Hume%20',
    );
    expect(parseRecordListQuery(url)).toEqual({
      ...DEFAULTS,
      page: 3,
      includeDeleted: true,
      sort: 'old',
      typeIds: ['abc123'],
      correspondent: 'Hume',
    });
  });

  it('falls back to page 1 for a non-positive or non-numeric page', () => {
    expect(parseRecordListQuery(new URL('http://x/data?page=0')).page).toBe(1);
    expect(parseRecordListQuery(new URL('http://x/data?page=nope')).page).toBe(1);
  });

  it('falls back to page 1 for fractional, overflowing or out-of-range pages', () => {
    for (const bad of ['1.5', '1e12', '1e21', '-3', '10001', 'Infinity', '']) {
      expect(parseRecordListQuery(new URL(`http://x/data?page=${bad}`)).page).toBe(1);
    }
    expect(parseRecordListQuery(new URL('http://x/data?page=10000')).page).toBe(10000);
  });

  it('caps the correspondent filter length', () => {
    const url = new URL(`http://x/data?correspondent=${'a'.repeat(500)}`);
    expect(parseRecordListQuery(url).correspondent).toHaveLength(100);
  });
});

describe('projectRecordRows', () => {
  it('parses each row type layout into a validated Layout', () => {
    const validLayout = {
      fields: [{ id: 'f1', label: 'Note', kind: 'text', writeTo: 'note' }],
    };
    const rows = [
      { id: '1', type: { id: 't1', layout: validLayout } },
      { id: '2', type: { id: 't2', layout: { not: 'a layout' } } },
    ];
    const projected = projectRecordRows(rows);
    expect(projected[0].type.layout).toEqual(validLayout);
    expect(projected[1].type.layout).toBeNull();
    // Non-type fields pass through untouched.
    expect(projected[0].id).toBe('1');
  });
});

describe('recordListParams / listRecordsOptions', () => {
  it('round-trips a parsed query through its params', () => {
    const query: RecordListQuery = {
      page: 4,
      includeDeleted: true,
      sort: 'old',
      sortBy: 'date',
      pageSize: 100,
      typeIds: ['abc', 'def'],
      correspondent: 'Hume',
      search: 'paris  1778',
      period: 'last7',
      dateBasis: 'createdAt',
      id: 'rec1',
      projectIds: ['p1', 'p2'],
      creatorId: 'u1',
      assigneeId: 'u2',
      scheduled: true,
      text: { note: 'treaty', footNote: 'copy' },
      amounts: {
        sum: { min: 5, max: 5 },
        hours: { min: 1.5, max: null },
        total: { min: null, max: -2 },
      },
    };
    const url = new URL(`http://x/data/records?${recordListParams(query)}`);
    expect(parseRecordListQuery(url)).toEqual(query);
  });

  it('reads scheduled=1 only', () => {
    expect(parseRecordListQuery(new URL('http://x/data?scheduled=1')).scheduled).toBe(true);
    expect(parseRecordListQuery(new URL('http://x/data?scheduled=0')).scheduled).toBe(false);
    expect(parseRecordListQuery(new URL('http://x/data')).scheduled).toBe(false);
  });

  it('omits default filters', () => {
    const query = parseRecordListQuery(new URL('http://x/data'));
    expect(recordListParams(query).toString()).toBe('page=1');
  });

  it('maps sort and an overriding type id onto listRecords options', () => {
    const query = parseRecordListQuery(new URL('http://x/data?sort=old&type=a'));
    expect(listRecordsOptions(query)).toMatchObject({ sortDir: 'asc', typeIds: ['a'] });
    expect(listRecordsOptions(query, []).typeIds).toEqual([]);
    expect(listRecordsOptions(query)).not.toHaveProperty('sort');
    expect(listRecordsOptions({ ...query, sort: 'new' }).sortDir).toBe('desc');
  });

  it('maps sort-by and page size onto listRecords options', () => {
    const query = parseRecordListQuery(new URL('http://x/data?by=date&size=250'));
    expect(listRecordsOptions(query)).toMatchObject({ sortBy: 'date', pageSize: 250 });
    expect(listRecordsOptions(query)).not.toHaveProperty('sort');
  });
});

describe('parseRecordListQuery: LIT-22 sort and page size', () => {
  const parse = (qs: string) => parseRecordListQuery(new URL(`http://x/data?${qs}`));

  it('reads sort-by date or created, falling back to created', () => {
    expect(parse('by=date').sortBy).toBe('date');
    expect(parse('by=createdAt').sortBy).toBe('createdAt');
    expect(parse('by=title').sortBy).toBe('createdAt');
  });

  it('reads only the offered page sizes, falling back to 25', () => {
    for (const size of [25, 50, 100, 250]) expect(parse(`size=${size}`).pageSize).toBe(size);
    for (const bad of ['10', '1000', '50.5', 'abc', ''])
      expect(parse(`size=${bad}`).pageSize).toBe(25);
  });

  it('omits the default sort-by and page size from the params', () => {
    const params = recordListParams({ ...DEFAULTS, sortBy: 'createdAt', pageSize: 25 });
    expect(params.has('by')).toBe(false);
    expect(params.has('size')).toBe(false);
    const set = recordListParams({ ...DEFAULTS, sortBy: 'date', pageSize: 50 });
    expect([set.get('by'), set.get('size')]).toEqual(['date', '50']);
  });
});

describe('parseRecordListQuery: LIT-19 filters', () => {
  const parse = (qs: string) => parseRecordListQuery(new URL(`http://x/data?${qs}`));

  it('reads search, period, basis and the id/person filters', () => {
    expect(
      parse('q=%20franklin%20paris%20&period=month&basis=createdAt&id=r1&creator=u1&assignee=u2'),
    ).toMatchObject({
      search: 'franklin paris',
      period: 'month',
      dateBasis: 'createdAt',
      id: 'r1',
      creatorId: 'u1',
      assigneeId: 'u2',
    });
  });

  it('falls back to all / date for an unknown period or basis', () => {
    expect(parse('period=decade&basis=updatedAt')).toMatchObject({
      period: 'all',
      dateBasis: 'date',
    });
  });

  it('reads repeated type and project ids, de-duplicated and capped', () => {
    expect(parse('type=a&type=b&type=a&project=p&project=')).toMatchObject({
      typeIds: ['a', 'b'],
      projectIds: ['p'],
    });
    const many = Array.from({ length: MAX_FILTER_IDS + 5 }, (_, i) => `type=t${i}`).join('&');
    expect(parse(many).typeIds).toHaveLength(MAX_FILTER_IDS);
  });

  it('drops an over-long id', () => {
    expect(parse(`id=${'x'.repeat(101)}`).id).toBeNull();
  });

  it('reads text-contains filters only for known text columns', () => {
    expect(TEXT_FILTER_COLUMNS).toContain('footNote');
    expect(parse('f.note=%20treaty%20&f.title=&f.status=ACTIVE&f.sum=3').text).toEqual({
      note: 'treaty',
    });
  });

  it('caps search and text filters', () => {
    const q = parse(`q=${'a'.repeat(500)}&f.note=${'b'.repeat(500)}`);
    expect(q.search).toHaveLength(200);
    expect(q.text.note).toHaveLength(200);
  });

  it('reads an exact amount as min = max, and an exact value wins over a range', () => {
    expect(parse('sum=12.5&sum.min=1').amounts).toEqual({ sum: { min: 12.5, max: 12.5 } });
  });

  it('reads open and closed amount ranges, ignoring bad numbers', () => {
    expect(parse('hours.min=2&total.max=100&sum.min=abc&sum.max=1e20').amounts).toEqual({
      hours: { min: 2, max: null },
      total: { min: null, max: 100 },
    });
  });

  it('omits default filters from the params', () => {
    expect(recordListParams({ ...DEFAULTS, page: 2 }).toString()).toBe('page=2');
  });

  it('writes an exact amount as a single param and a range as min/max', () => {
    const params = recordListParams({
      ...DEFAULTS,
      amounts: { sum: { min: 3, max: 3 }, hours: { min: 1, max: 4 } },
    });
    expect(params.get('sum')).toBe('3');
    expect(params.get('sum.min')).toBeNull();
    expect([params.get('hours.min'), params.get('hours.max')]).toEqual(['1', '4']);
  });
});
