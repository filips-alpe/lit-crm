import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import SelectionBar from './SelectionBar.svelte';

const base = {
  ids: ['a', 'b'],
  total: 10,
  search: 'q=x',
  resolved: null,
  resolving: false,
  failed: false,
  onselectall: () => {},
  onclear: () => {},
  onchanged: () => {},
};
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent?.trim());

describe('SelectionBar (LIT-26)', () => {
  it('shows nothing without a selection', () => {
    render(SelectionBar, { ...base, ids: [] });
    expect(document.querySelector('[data-testid="selection-bar"]')).toBeNull();
  });

  it('shows the count, offers select-all-matching and clear', () => {
    const onselectall = vi.fn();
    const onclear = vi.fn();
    render(SelectionBar, { ...base, onselectall, onclear });
    expect(document.querySelector('[role="status"]')?.textContent?.trim()).toBe('2 selected');
    expect(buttons()).toContain('Select all 10 matching');
    expect(buttons()).toContain('Clear selection');
    const byText = (t: string) =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === t);
    byText('Select all 10 matching')?.click();
    byText('Clear selection')?.click();
    expect(onselectall).toHaveBeenCalledOnce();
    expect(onclear).toHaveBeenCalledOnce();
  });

  it('hides select-all once everything matching is selected', () => {
    render(SelectionBar, { ...base, ids: ['a', 'b'], total: 2 });
    expect(buttons()).not.toContain('Select all 2 matching');
  });

  it('shows the cap when the resolved selection was truncated', () => {
    render(SelectionBar, {
      ...base,
      ids: Array.from({ length: 1000 }, (_, i) => String(i)),
      total: 1500,
      resolved: { ids: [], total: 1500, cap: 1000, truncated: true },
    });
    expect(document.querySelector('[data-testid="selection-cap"]')?.textContent).toContain(
      'capped at 1000',
    );
  });

  it('shows an error when resolving failed', () => {
    render(SelectionBar, { ...base, failed: true });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
  });
});
