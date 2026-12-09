import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import FiltersPage from './+page.svelte';

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'f1',
    name: 'Franklin letters',
    query: 'q=franklin',
    status: 'ACTIVE',
    version: 'v1',
    criteria: [{ kind: 'search', value: 'franklin' }],
    ...over,
  };
}
const renderPage = (rows: unknown[], form: unknown = null, includeDeleted = false) =>
  render(FiltersPage, { data: { rows, includeDeleted }, form } as never);
const rows = () => Array.from(document.querySelectorAll('[data-testid="saved-filter-row"]'));

describe('/filters page', () => {
  it('lists rows with a summary and an apply link to /data', () => {
    renderPage([row(), row({ id: 'f2', name: 'Other', query: '', criteria: [] })]);
    expect(rows().length).toBe(2);
    expect(rows()[0].textContent).toContain('franklin');
    const apply = rows()[0].querySelector<HTMLAnchorElement>('a.btn');
    expect(apply?.getAttribute('href')).toBe('/data?q=franklin');
  });

  it('marks deleted rows, offers restore and no apply or rename', () => {
    renderPage([row({ status: 'INACTIVE' })], null, true);
    const r = rows()[0];
    expect(r.querySelector('form[action="?/restore"]')).not.toBeNull();
    expect(r.querySelector('form[action="?/delete"]')).toBeNull();
    expect(r.querySelector('form[action="?/rename"]')).toBeNull();
    expect(r.querySelector('a.btn')).toBeNull();
  });

  it('shows a rename error on the right row only', () => {
    renderPage([row(), row({ id: 'f2', name: 'Other' })], {
      errors: { name: 'Bad name' },
      values: { id: 'f2', name: 'x'.repeat(3) },
    });
    expect(rows()[0].textContent).not.toContain('Bad name');
    expect(rows()[1].textContent).toContain('Bad name');
    expect(rows()[1].querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('xxx');
    expect(rows()[0].querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe(
      'Franklin letters',
    );
  });
});
