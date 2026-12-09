import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import RecordConflictHarness from './RecordConflictHarness.svelte';
import type { RecordConflictMessage } from '$lib/forms/conflict';

const conflict: RecordConflictMessage = {
  deleted: false,
  version: '2026-01-02T00:00:00.000Z',
  fields: [{ field: 'title', label: 'Subject', base: 'A', current: 'Theirs', incoming: 'Mine' }],
};

describe('RecordConflict', () => {
  it('shows both values and resubmits the editor’s typed input at the current version', async () => {
    const posted: Record<string, unknown>[] = [];
    render(RecordConflictHarness, {
      conflict,
      values: { title: 'Mine', note: 'typed', _version: 'old', _base: '{"title":"A","note":"n"}' },
      onSubmit: (v: Record<string, unknown>) => posted.push(v),
    });
    await expect.element(page.getByText('Theirs', { exact: false }).first()).toBeVisible();
    await expect.element(page.getByText('Mine', { exact: false }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Save with these choices' }).click();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      title: 'Mine',
      note: 'typed',
      _version: '2026-01-02T00:00:00.000Z',
    });
    // "mine" rebases the clashing field onto the current value so it is not a clash again.
    expect(JSON.parse(posted[0]._base as string)).toEqual({ title: 'Theirs', note: 'n' });
  });

  it('takes the other value when "theirs" is picked', async () => {
    const posted: Record<string, unknown>[] = [];
    render(RecordConflictHarness, {
      conflict,
      values: { title: 'Mine', _version: 'old', _base: '{"title":"A"}' },
      onSubmit: (v: Record<string, unknown>) => posted.push(v),
    });
    await page.getByRole('radio').first().click(); // "Theirs" is listed first
    await page.getByRole('button', { name: 'Save with these choices' }).click();
    expect(posted[0].title).toBe('Theirs');
  });

  it('says so when the record is gone and offers no choices', async () => {
    render(RecordConflictHarness, {
      conflict: { deleted: true, version: null, fields: [] },
      values: { title: 'Mine' },
      onSubmit: () => {},
    });
    await expect.element(page.getByText('deleted by someone else', { exact: false })).toBeVisible();
    await expect.element(page.getByRole('button')).not.toBeInTheDocument();
  });
});
