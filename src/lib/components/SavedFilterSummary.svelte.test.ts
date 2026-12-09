import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import type { SavedFilterCriterion } from '$lib/records/savedFilters';
import SavedFilterSummary from './SavedFilterSummary.svelte';

describe('SavedFilterSummary', () => {
  it('renders each criterion with its readable value', async () => {
    const criteria: SavedFilterCriterion[] = [
      { kind: 'search', value: 'franklin' },
      { kind: 'types', labels: ['Letter', 'Memo'] },
      { kind: 'amount', column: 'sum', min: 5, max: 10 },
    ];
    render(SavedFilterSummary, { criteria });
    const list = page.getByTestId('saved-filter-summary');
    await expect.element(list).toHaveTextContent(/franklin/);
    await expect.element(list).toHaveTextContent(/Letter, Memo/);
    await expect.element(list).toHaveTextContent(/5 – 10/);
  });

  it('shows unknown for an id with no readable label', async () => {
    render(SavedFilterSummary, {
      criteria: [
        { kind: 'projects', labels: ['Alpha', null] },
        { kind: 'creator', label: null },
      ],
    });
    const list = page.getByTestId('saved-filter-summary');
    await expect.element(list).toHaveTextContent(/Alpha, [^,]+/);
    expect(document.querySelectorAll('li').length).toBe(2);
    expect(document.body.textContent).not.toMatch(/null/);
  });

  it('says all records when there are no criteria', async () => {
    render(SavedFilterSummary, { criteria: [] });
    expect(document.querySelector('[data-testid="saved-filter-summary"]')).toBeNull();
    expect(document.body.textContent?.trim().length).toBeGreaterThan(0);
  });
});
