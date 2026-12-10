import { describe, expect, it } from 'vitest';
import { selectionKey, toggleAll, toggleId } from './selection';

describe('selection (LIT-26)', () => {
  it('toggles one id without mutating the set', () => {
    const a = new Set(['1']);
    const b = toggleId(a, '2');
    expect([...b]).toEqual(['1', '2']);
    expect([...toggleId(b, '1')]).toEqual(['2']);
    expect([...a]).toEqual(['1']);
  });

  it('toggleAll selects the missing ids, or removes them all when all were selected', () => {
    expect([...toggleAll(new Set(['1']), ['1', '2'])]).toEqual(['1', '2']);
    expect([...toggleAll(new Set(['1', '2', '3']), ['1', '2'])]).toEqual(['3']);
    expect(toggleAll(new Set(), []).size).toBe(0);
  });

  it('keys a selection by the query, not by paging, view or param order', () => {
    expect(selectionKey('q=a&type=t&page=3&size=50&view=grid')).toBe(selectionKey('type=t&q=a'));
    expect(selectionKey('q=a')).not.toBe(selectionKey('q=b'));
  });
});
