import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { parseRecordListQuery } from '$lib/records/listQuery';
import RecordListFilters from './RecordListFilters.svelte';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));

const typeOptions = [
  { id: 't1', code: 'Letter' },
  { id: 't2', code: 'Memo' },
];
const projectOptions = [{ id: 'p1', code: 'Alpha', color: '#111111' }];
const userOptions = [
  { id: 'u1', name: 'Alice', username: 'alice', color: '#222222', avatarSeed: null },
  { id: 'u2', name: 'Bob', username: 'bob', color: '#333333', avatarSeed: null },
];

function setup(qs: string) {
  const url = new URL(`http://localhost/data${qs ? `?${qs}` : ''}`);
  return render(RecordListFilters, {
    url,
    filters: parseRecordListQuery(url),
    typeOptions,
    projectOptions,
    userOptions,
  });
}

const q = <T extends Element>(sel: string) => document.querySelector<T>(sel);

describe('RecordListFilters', () => {
  beforeEach(() => goto.mockReset());

  it('shows the search, marks the active period and basis, and keeps other params in links', () => {
    setup('q=hello&period=past&basis=createdAt&view=grid&page=3');
    expect(q<HTMLInputElement>('input[name="q"]')?.value).toBe('hello');
    const current = Array.from(document.querySelectorAll('a[aria-current="true"]')).map((a) =>
      a.textContent?.trim(),
    );
    expect(current).toEqual(['Past', 'Created']);
    const today = Array.from(document.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'Today',
    );
    // Paging restarts; search, basis and view survive.
    expect(today?.getAttribute('href')).toBe(
      '/data?q=hello&period=today&basis=createdAt&view=grid',
    );
    const all = Array.from(document.querySelectorAll('a')).find(
      (a) => a.textContent?.trim() === 'All time',
    );
    expect(all?.getAttribute('href')).toBe('/data?q=hello&basis=createdAt&view=grid');
  });

  it('offers every period preset', () => {
    setup('');
    const nav = q('nav[aria-label="Period"]');
    expect(nav?.querySelectorAll('a')).toHaveLength(11);
  });

  it('keeps the panel closed with no field filter', () => {
    setup('');
    expect(q<HTMLDetailsElement>('details')?.open).toBe(false);
    expect(q('[data-testid="filter-count"]')).toBeNull();
  });

  it('pre-fills the panel from the URL and counts the active filters', () => {
    setup('type=t1&type=t2&project=p1&creator=u2&f.footNote=fn&sum.min=5&hours=2&id=r9');
    expect(q<HTMLDetailsElement>('details')?.open).toBe(true);
    expect(q('[data-testid="filter-count"]')?.textContent?.trim()).toBe('7');
    expect(q<HTMLInputElement>('input[name="id"]')?.value).toBe('r9');
    const checked = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked'),
    ).map((c) => `${c.name}=${c.value}`);
    expect(checked).toEqual(['type=t1', 'type=t2', 'project=p1']);
    expect(q<HTMLSelectElement>('select[name="creator"]')?.value).toBe('u2');
    expect(q<HTMLSelectElement>('select[name="assignee"]')?.value).toBe('');
    expect(q<HTMLInputElement>('input[name="f.footNote"]')?.value).toBe('fn');
    expect(q<HTMLInputElement>('input[name="sum.min"]')?.value).toBe('5');
    expect(q<HTMLInputElement>('input[name="sum.max"]')?.value).toBe('');
    // An exact amount shows as equal min and max.
    expect(q<HTMLInputElement>('input[name="hours.min"]')?.value).toBe('2');
    expect(q<HTMLInputElement>('input[name="hours.max"]')?.value).toBe('2');
    expect(
      Array.from(document.querySelectorAll('a')).find(
        (a) => a.textContent?.trim() === 'Clear filters',
      ),
    ).toBeTruthy();
  });

  it('submits the search without empty fields, keeping the panel filters', () => {
    setup('q=old&type=t1&type=t2&period=today&page=2');
    const input = q<HTMLInputElement>('input[name="q"]')!;
    input.value = '  new words ';
    q<HTMLFormElement>('form[role="search"]')!.requestSubmit();
    expect(goto).toHaveBeenCalledWith('/data?type=t1&type=t2&period=today&q=new+words', {
      keepFocus: true,
    });
  });

  it('submits the panel with only the filled fields and keeps search and period', () => {
    setup('q=abc&period=year&creator=u1&page=5');
    q<HTMLInputElement>('input[name="f.note"]')!.value = 'invoice';
    q<HTMLInputElement>('input[name="total.max"]')!.value = '100';
    q<HTMLInputElement>('input[value="t2"]')!.checked = true;
    q<HTMLSelectElement>('select[name="creator"]')!.value = '';
    q<HTMLFormElement>('details form')!.requestSubmit();
    expect(goto).toHaveBeenCalledWith(
      '/data?q=abc&period=year&type=t2&f.note=invoice&total.max=100',
      { keepFocus: true },
    );
  });
});
