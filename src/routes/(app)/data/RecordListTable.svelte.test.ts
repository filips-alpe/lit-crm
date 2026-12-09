import { describe, expect, it, vi } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render } from 'vitest-browser-svelte';
import RecordListTable from './RecordListTable.svelte';

const letter = {
  id: 't-letter',
  code: 'letter',
  color: '#3b82f6',
  iconSeed: null,
  layout: {
    fields: [
      { id: 'a', label: 'Subject', kind: 'text' as const, writeTo: 'title' },
      { id: 'b', label: 'Recipient', kind: 'text' as const, writeTo: 'to' },
      { id: 'c', label: 'Fee', kind: 'number' as const, writeTo: 'sum' },
    ],
  },
};
const memo = {
  id: 't-memo',
  code: 'memo',
  color: '#10b981',
  iconSeed: null,
  layout: {
    fields: [
      { id: 'x', label: 'Body', kind: 'text' as const, writeTo: 'note' },
      { id: 'y', label: 'Heading', kind: 'text' as const, writeTo: 'title' },
    ],
  },
};

const row = (id: string, type: typeof letter, extra: Record<string, unknown> = {}) => ({
  id,
  createdAt: '2026-01-02T00:00:00Z',
  date: '1778-02-06T00:00:00Z',
  status: 'ACTIVE',
  creator: { username: 'alice', name: 'Alice A', color: '#000', avatarSeed: null },
  title: null,
  note: null,
  type,
  ...extra,
});

const props = {
  sortBy: 'createdAt' as const,
  hrefFor: (id: string) => `/data/${id}`,
  onopen: vi.fn(),
  openLabel: (r: { id: string }) => `Open ${r.id}`,
};

const headers = () =>
  [...document.querySelectorAll('[data-testid="record-list-table"] thead th')].map((th) =>
    th.textContent?.trim(),
  );

describe('RecordListTable', () => {
  it('shows a single type with every column of its layout', () => {
    render(RecordListTable, {
      ...props,
      rows: [row('r1', letter, { title: 'Treaty', to: 'Vergennes', sum: 12 })],
    });
    expect(headers()).toEqual([
      'Type',
      'Added',
      'Subject',
      'Recipient',
      'Fee',
      'Projects',
      'Creator',
    ]);
    const cells = [...document.querySelectorAll('tbody td')].map((td) => td.textContent?.trim());
    expect(cells).toContain('Treaty');
    expect(cells).toContain('Vergennes');
    expect(cells).toContain('Alice A');
    expect(document.querySelector('a[aria-label="Open r1"]')?.getAttribute('href')).toBe(
      '/data/r1',
    );
  });

  it('shows only the common columns for a mixed-type list', () => {
    render(RecordListTable, {
      ...props,
      rows: [row('r1', letter, { title: 'Treaty' }), row('r2', memo, { title: 'Minutes' })],
    });
    expect(headers()).toEqual(['Type', 'Added', 'Subject', 'Projects', 'Creator']);
    const text = document.querySelector('tbody')?.textContent ?? '';
    expect(text).toContain('Treaty');
    expect(text).toContain('Minutes');
  });

  it('heads the date column by the sort basis and shows the masked placeholder', () => {
    render(RecordListTable, {
      ...props,
      sortBy: 'date',
      rows: [row('r1', letter, { sum: null, amountsMasked: true })],
    });
    expect(headers()[1]).toBe('Date');
    expect(document.querySelector('tbody')?.textContent).toContain('1778');
    expect(document.querySelector('tbody')?.textContent).toContain('Hidden');
  });

  it('renders the row actions snippet in a last column with a screen-reader header (LIT-23)', () => {
    const actions = createRawSnippet((r: () => { id: string }) => ({
      render: () => `<button type="submit">Deactivate ${r().id}</button>`,
    }));
    render(RecordListTable, {
      ...props,
      rows: [row('r1', letter), row('r2', letter)],
      actions,
    });
    expect(headers().at(-1)).toBe('Actions');
    const lastCells = [...document.querySelectorAll('tbody tr')].map((tr) =>
      tr.querySelector('td:last-child')?.textContent?.trim(),
    );
    expect(lastCells).toEqual(['Deactivate r1', 'Deactivate r2']);
  });

  it('has no actions column when no actions snippet is given', () => {
    render(RecordListTable, { ...props, rows: [row('r1', letter)] });
    expect(headers()).not.toContain('Actions');
    expect(document.querySelector('tbody button')).toBeNull();
  });
});
