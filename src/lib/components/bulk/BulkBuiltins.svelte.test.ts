import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
// `deserialize` needs the SvelteKit client runtime; the wire format is SvelteKit's own concern.
vi.mock('$app/forms', () => ({
  deserialize: () => ({
    type: 'success',
    status: 200,
    data: {
      bulk: {
        op: 'duplicate',
        ok: [],
        failed: [{ id: 'rec-x', reason: 'forbidden' }],
        created: [],
      },
    },
  }),
}));

import BulkBuiltins from './BulkBuiltins.svelte';

const list = {
  fields: [{ id: 'title', label: 'Title' }],
  includeDeleted: false,
  projects: [{ id: 'p1', code: 'P1' }],
};
const texts = () => [...document.querySelectorAll('button')].map((b) => b.textContent?.trim());

afterEach(() => vi.unstubAllGlobals());

describe('BulkBuiltins (LIT-26)', () => {
  it('offers Deactivate for a normal list, Restore for a deleted one', () => {
    render(BulkBuiltins, { props: { placement: 'bulk', ids: ['a'], search: '', list } });
    expect(texts()).toContain('Deactivate');
    expect(texts()).not.toContain('Restore');
    document.body.innerHTML = '';
    render(BulkBuiltins, {
      props: {
        placement: 'bulk',
        ids: ['a'],
        search: '',
        list: { ...list, includeDeleted: true },
      },
    });
    expect(texts()).toContain('Restore');
  });

  it('explains the field edit is for one type when the list is mixed', () => {
    render(BulkBuiltins, {
      props: {
        placement: 'bulk',
        ids: ['a'],
        search: '',
        list: { ...list, fields: [] },
      },
    });
    expect(document.body.textContent).toContain('Pick a single type');
  });

  it('posts duplicate and shows the failed records', async () => {
    const body = 'ignored';
    const fetchMock = vi.fn(async () => new Response(body));
    vi.stubGlobal('fetch', fetchMock);
    const onchanged = vi.fn();
    render(BulkBuiltins, { props: { placement: 'bulk', ids: ['a'], search: '', list, onchanged } });
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Duplicate')
      ?.click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="bulk-actions"]')?.textContent).toContain(
        'Not allowed',
      ),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(onchanged).not.toHaveBeenCalled();
  });
});
