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
    expect(buttons()).toEqual(['Select all 10 matching', 'Clear selection']);
    document.querySelectorAll('button')[0].click();
    document.querySelectorAll('button')[1].click();
    expect(onselectall).toHaveBeenCalledOnce();
    expect(onclear).toHaveBeenCalledOnce();
  });

  it('hides select-all once everything matching is selected', () => {
    render(SelectionBar, { ...base, ids: ['a', 'b'], total: 2 });
    expect(buttons()).toEqual(['Clear selection']);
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
