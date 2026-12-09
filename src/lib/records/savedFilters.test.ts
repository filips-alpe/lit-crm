import { describe, expect, it } from 'vitest';
import { parseRecordListQuery } from '$lib/records/listQuery';
import {
  MAX_SAVED_FILTER_NAME,
  savedFilterCriteria,
  savedFilterName,
  savedFilterQuery,
  savedFilterRefs,
} from './savedFilters';

describe('savedFilterName', () => {
  it('trims and keeps a valid name', () => {
    expect(savedFilterName('  Letters 1776 ')).toBe('Letters 1776');
  });

  it('refuses empty, blank, missing and too-long names', () => {
    expect(savedFilterName('')).toBeNull();
    expect(savedFilterName('   ')).toBeNull();
    expect(savedFilterName(null)).toBeNull();
    expect(savedFilterName(undefined)).toBeNull();
    expect(savedFilterName('x'.repeat(MAX_SAVED_FILTER_NAME))).toHaveLength(MAX_SAVED_FILTER_NAME);
    expect(savedFilterName('x'.repeat(MAX_SAVED_FILTER_NAME + 1))).toBeNull();
  });
});

describe('savedFilterQuery', () => {
  it('drops the page and keeps filters, sort and page size', () => {
    const q = savedFilterQuery('?page=3&q=franklin&type=t1&type=t2&period=year&by=date&size=50');
    const params = new URLSearchParams(q);
    expect(params.has('page')).toBe(false);
    expect(params.get('q')).toBe('franklin');
    expect(params.getAll('type')).toEqual(['t1', 't2']);
    expect(params.get('by')).toBe('date');
    expect(params.get('size')).toBe('50');
  });

  it('drops unknown and invalid params and omits defaults', () => {
    expect(savedFilterQuery('evil=1&size=7&sort=new&period=bogus')).toBe('');
  });

  it('accepts URLSearchParams and round-trips through the list parser', () => {
    const src = new URLSearchParams('q=a b&project=p1&creator=u1&f.note=x&sum.min=5&deleted=1');
    const saved = savedFilterQuery(src);
    const again = savedFilterQuery(saved);
    expect(again).toBe(saved);
    const parsed = parseRecordListQuery(new URL(`http://x/data?${saved}`));
    expect(parsed).toMatchObject({
      search: 'a b',
      projectIds: ['p1'],
      creatorId: 'u1',
      text: { note: 'x' },
      amounts: { sum: { min: 5, max: null } },
      includeDeleted: true,
      page: 1,
    });
  });
});

describe('savedFilterRefs', () => {
  it('collects the type, project and person ids a query names, people once', () => {
    expect(savedFilterRefs('type=t1&type=t2&project=p1&creator=u1&assignee=u1')).toEqual({
      typeIds: ['t1', 't2'],
      projectIds: ['p1'],
      userIds: ['u1'],
    });
  });

  it('is empty for an empty query', () => {
    expect(savedFilterRefs('')).toEqual({ typeIds: [], projectIds: [], userIds: [] });
  });
});

describe('savedFilterCriteria', () => {
  const labels = {
    types: { t1: 'LETTER' },
    projects: { p1: 'FRANKLIN' },
    users: { u1: 'Ben' },
  };

  it('is empty for the default list', () => {
    expect(savedFilterCriteria('', labels)).toEqual([]);
  });

  it('lists every criterion in display order, defaults left out', () => {
    const query =
      'q=stamp+act&period=year&basis=createdAt&id=r9&type=t1&project=p1&creator=u1&assignee=u1' +
      '&correspondent=Hume&f.note=tax&sum.min=5&hours=2&deleted=1&sort=old&by=date&size=100';
    expect(savedFilterCriteria(query, labels)).toEqual([
      { kind: 'search', value: 'stamp act' },
      { kind: 'period', period: 'year', basis: 'createdAt' },
      { kind: 'id', value: 'r9' },
      { kind: 'types', labels: ['LETTER'] },
      { kind: 'projects', labels: ['FRANKLIN'] },
      { kind: 'creator', label: 'Ben' },
      { kind: 'assignee', label: 'Ben' },
      { kind: 'correspondent', value: 'Hume' },
      { kind: 'text', column: 'note', value: 'tax' },
      { kind: 'amount', column: 'sum', min: 5, max: null },
      { kind: 'amount', column: 'hours', min: 2, max: 2 },
      { kind: 'deleted' },
      { kind: 'sort', by: 'date', dir: 'old' },
      { kind: 'size', value: 100 },
    ]);
  });

  it('gives a null label for ids that are missing or unreadable', () => {
    expect(savedFilterCriteria('type=t1&type=gone&project=gone&creator=gone', labels)).toEqual([
      { kind: 'types', labels: ['LETTER', null] },
      { kind: 'projects', labels: [null] },
      { kind: 'creator', label: null },
    ]);
  });
});
