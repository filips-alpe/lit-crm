import { describe, expect, it } from 'vitest';
import {
  exportColumns,
  headerRow,
  LIST_SEPARATOR,
  rowCells,
  type ExportRecordRow,
  type ExportType,
} from './columns';

const HEADERS = {
  type: 'Type',
  creator: 'Creator',
  assignee: 'Assignee',
  projects: 'Projects',
  createdAt: 'Created',
};

const invoice: ExportType = {
  id: 't1',
  code: 'invoice',
  layout: {
    fields: [
      { id: 'a', label: 'Title', kind: 'text', writeTo: 'title' },
      { id: 'b', label: 'Due', kind: 'date', writeTo: 'date' },
      { id: 'c', label: 'Sum', kind: 'number', writeTo: 'sum' },
      { id: 'd', label: 'Refs', kind: 'list', writeTo: 'references' },
      { id: 'e', label: 'Who', kind: 'user', writeTo: 'assigneeId' },
      { id: 'f', label: 'Starts', kind: 'datetime', writeTo: 'start' },
      { id: 'g', label: 'Parent', kind: 'record', writeTo: 'recordId' },
    ],
  },
};

const memo: ExportType = {
  id: 't2',
  code: 'memo',
  layout: {
    fields: [
      { id: 'x', label: 'Heading', kind: 'text', writeTo: 'title' },
      { id: 'y', label: 'Who', kind: 'user', writeTo: 'assigneeId' },
      { id: 'z', label: 'Body', kind: 'markdown', writeTo: 'text' },
    ],
  },
};

function row(extra: Partial<ExportRecordRow> = {}): ExportRecordRow {
  return {
    id: 'r1',
    createdAt: new Date('2026-03-04T05:06:07.000Z'),
    typeId: 't1',
    type: { code: 'invoice' },
    creator: { username: 'alice' },
    assignee: { username: 'bob' },
    owner: null,
    record: { id: 'p1', title: 'Parent' },
    projects: [{ project: { code: 'P1' } }, { project: { code: 'P2' } }],
    title: 'Hello, "world"',
    date: new Date('2026-01-05T00:00:00.000Z'),
    start: new Date('2026-01-05T09:30:00.000Z'),
    references: ['a', 'b'],
    sum: 12.5,
    hours: null,
    total: null,
    amountsMasked: false,
    ...extra,
  };
}

describe('exportColumns: one type', () => {
  it('uses the layout labels in layout order', () => {
    const cols = exportColumns([invoice], HEADERS);
    expect(headerRow(cols, null)).toEqual([
      'Title',
      'Due',
      'Sum',
      'Refs',
      'Who',
      'Starts',
      'Parent',
    ]);
  });

  it('exports machine values: ISO dates, plain numbers, joined lists', () => {
    const cols = exportColumns([invoice], HEADERS);
    expect(rowCells(cols, row())).toEqual([
      'Hello, "world"',
      '2026-01-05',
      12.5,
      `a${LIST_SEPARATOR}b`,
      'bob',
      '2026-01-05T09:30:00.000Z',
      'Parent',
    ]);
  });

  it('exports a masked amount empty, never 0, and an unset value empty', () => {
    const cols = exportColumns([invoice], HEADERS);
    const cells = rowCells(
      cols,
      row({ sum: null, amountsMasked: true, date: null, references: [] }),
    );
    expect(cells[2]).toBeNull();
    expect(cells[1]).toBeNull();
    expect(cells[3]).toBeNull();
  });

  it('keeps a stored 0 as 0', () => {
    expect(rowCells(exportColumns([invoice], HEADERS), row({ sum: 0 }))[2]).toBe(0);
  });

  it('notes withheld amounts on the amount headers only when asked', () => {
    const cols = exportColumns([invoice], HEADERS);
    expect(headerRow(cols, 'withheld')[2]).toBe('Sum (withheld)');
    expect(headerRow(cols, 'withheld')[0]).toBe('Title');
  });
});

describe('exportColumns: mixed types', () => {
  it('keeps the common columns, then type, creator, assignee, projects, createdAt', () => {
    const cols = exportColumns([invoice, memo], HEADERS);
    expect(headerRow(cols, null)).toEqual([
      'Title',
      'Type',
      'Creator',
      'Assignee',
      'Projects',
      'Created',
    ]);
    expect(rowCells(cols, row())).toEqual([
      'Hello, "world"',
      'invoice',
      'alice',
      'bob',
      `P1${LIST_SEPARATOR}P2`,
      '2026-03-04T05:06:07.000Z',
    ]);
  });

  it('has only the fixed columns when nothing is common, and none for an empty list', () => {
    const other: ExportType = { id: 't3', code: 'x', layout: null };
    expect(headerRow(exportColumns([invoice, other], HEADERS), null)).toHaveLength(5);
    expect(headerRow(exportColumns([], HEADERS), null)).toHaveLength(5);
  });
});
