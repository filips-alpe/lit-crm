import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import RecordListTotals from './RecordListTotals.svelte';

const text = () =>
  document.querySelector('[data-testid="record-list-totals"]')?.textContent?.replace(/\s+/g, ' ');

describe('RecordListTotals', () => {
  it('shows the count and the formatted sum, hours and total', () => {
    render(RecordListTotals, {
      totals: { count: 5, sum: 151, hours: 7.5, total: 175, masked: 0, partial: false },
    });
    const t = text() ?? '';
    expect(t).toContain('Rows: 5');
    expect(t).toMatch(/Sum €151\.00/);
    expect(t).toContain('Hours 7.5 h');
    expect(t).toMatch(/Total €175\.00/);
    expect(t).not.toContain('partial');
  });

  it('flags partial totals with the number of masked rows', () => {
    render(RecordListTotals, {
      totals: { count: 3, sum: 0, hours: 0, total: 0, masked: 2, partial: true },
    });
    expect(text()).toContain('partial: 2 hidden');
    expect(
      document.querySelector(
        '[title="Rows whose amounts you may not see are left out of the totals"]',
      ),
    ).not.toBeNull();
  });
});
