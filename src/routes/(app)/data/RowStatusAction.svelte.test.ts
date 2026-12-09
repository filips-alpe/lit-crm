import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import RowStatusAction from './RowStatusAction.svelte';

const row = (status: string, canWrite = true) => ({
  id: 'r1',
  status,
  updatedAt: new Date('2026-12-09T10:00:00.000Z'),
  canWrite,
});
const form = () => document.querySelector('form');
const hidden = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)?.value;

describe('RowStatusAction (LIT-23)', () => {
  it('offers Deactivate on an ACTIVE row, posting its id and the version the list showed', async () => {
    render(RowStatusAction, { row: row('ACTIVE'), name: 'letter · R1', ondone: vi.fn() });
    await expect
      .element(page.getByRole('button', { name: 'Deactivate letter · R1' }))
      .toBeInTheDocument();
    expect(form()?.getAttribute('action')).toBe('?/deactivate');
    expect(form()?.getAttribute('method')).toBe('POST');
    expect(hidden('id')).toBe('r1');
    expect(hidden('version')).toBe('2026-12-09T10:00:00.000Z');
    expect(document.querySelector('[data-testid="row-restore"]')).toBeNull();
  });

  it('offers Restore on an INACTIVE row', async () => {
    render(RowStatusAction, { row: row('INACTIVE'), name: 'letter · R1', ondone: vi.fn() });
    await expect
      .element(page.getByRole('button', { name: 'Restore letter · R1' }))
      .toBeInTheDocument();
    expect(form()?.getAttribute('action')).toBe('?/restore');
    expect(document.querySelector('[data-testid="row-deactivate"]')).toBeNull();
  });

  it('accepts a version that arrived as a string (rows loaded by infinite scroll)', async () => {
    render(RowStatusAction, {
      row: { ...row('ACTIVE'), updatedAt: '2026-12-09T10:00:00.000Z' },
      name: 'x',
      ondone: vi.fn(),
    });
    await expect.element(page.getByRole('button')).toBeInTheDocument();
    expect(hidden('version')).toBe('2026-12-09T10:00:00.000Z');
  });

  it('renders nothing for a row the user cannot write', async () => {
    render(RowStatusAction, { row: row('ACTIVE', false), name: 'x', ondone: vi.fn() });
    expect(form()).toBeNull();
    expect(document.querySelector('button')).toBeNull();
  });
});
