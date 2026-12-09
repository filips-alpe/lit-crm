import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ExportMenu from './ExportMenu.svelte';

const links = () => [...document.querySelectorAll<HTMLAnchorElement>('details a')];

describe('ExportMenu (LIT-27)', () => {
  it('offers CSV and XLSX downloads of the current list params, without paging', () => {
    render(ExportMenu, {
      search: new URLSearchParams('type=t1&q=lamp&page=3&sort=old&format=csv'),
      count: 12,
    });
    expect(document.querySelector('summary')?.textContent?.trim()).toBe('Export');
    const found = links();
    expect(found.map((a) => a.textContent?.trim())).toEqual(['CSV (.csv)', 'Excel (.xlsx)']);
    for (const [a, format] of [
      [found[0], 'csv'],
      [found[1], 'xlsx'],
    ] as const) {
      expect(a.hasAttribute('download')).toBe(true);
      const url = new URL(a.href);
      expect(url.pathname).toBe('/data/export');
      expect([...url.searchParams]).toEqual([
        ['type', 't1'],
        ['q', 'lamp'],
        ['sort', 'old'],
        ['format', format],
      ]);
    }
  });

  it('says the list is above the cap instead of offering a download', () => {
    render(ExportMenu, { search: new URLSearchParams(), count: 25, cap: 20 });
    expect(links()).toHaveLength(0);
    expect(document.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'Export is limited to 20 records; this list has 25. Narrow the filters to export it.',
    );
  });
});
