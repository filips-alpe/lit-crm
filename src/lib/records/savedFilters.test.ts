import { describe, expect, it } from 'vitest';
import { parseRecordListQuery } from '$lib/records/listQuery';
import { MAX_SAVED_FILTER_NAME, savedFilterName, savedFilterQuery } from './savedFilters';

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
