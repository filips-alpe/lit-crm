import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import SavedFilterBar from './SavedFilterBar.svelte';

const saved = [
  { id: 'f1', name: 'Franklin letters', query: 'q=franklin&type=t1' },
  { id: 'f2', name: 'Everything', query: '' },
];
const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>('details a'));

describe('SavedFilterBar', () => {
  it('links each saved filter to /data with its query and marks the active one', () => {
    render(SavedFilterBar, { savedFilters: saved, currentQuery: 'q=franklin&type=t1' });
    const hrefs = links().map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/data?q=franklin&type=t1');
    expect(hrefs).toContain('/data');
    expect(hrefs).toContain('/filters');
    const current = document.querySelectorAll('a[aria-current="true"]');
    expect(current.length).toBe(1);
    expect(current[0].textContent?.trim()).toBe('Franklin letters');
  });

  it('posts the current query and the typed name to the saveFilter action', () => {
    render(SavedFilterBar, { savedFilters: [], currentQuery: 'q=x' });
    const form = document.querySelector<HTMLFormElement>('form')!;
    expect(form.getAttribute('action')).toBe('?q=x&/saveFilter');
    expect(document.querySelector<HTMLInputElement>('input[name="query"]')?.value).toBe('q=x');
    expect(document.querySelector('input[name="name"]')).not.toBeNull();
  });

  it('shows a name error and keeps what was typed', () => {
    render(SavedFilterBar, {
      savedFilters: [],
      currentQuery: '',
      result: { errors: { name: 'Name too long' }, values: { name: 'abc' } },
    });
    expect(document.body.textContent).toContain('Name too long');
    const input = document.querySelector<HTMLInputElement>('input[name="name"]')!;
    expect(input.value).toBe('abc');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a saved notice with the name', () => {
    render(SavedFilterBar, {
      savedFilters: [],
      currentQuery: '',
      result: { savedFilter: { id: 'f9', name: 'Mine' } },
    });
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Mine');
  });
});
