import type { Layout } from '$lib/schemas/types';
import { isAmountColumn } from '$lib/fields/amounts';

/**
 * LIT-27: the columns of a record-list export. Pure (no database), so the CSV and XLSX
 * writers and LIT-17's tool export share one definition of "what a row looks like".
 *
 * - One type in the list: that type's layout labels, in layout order.
 * - Several types: the layout columns every type in the list writes (labelled as the
 *   first type labels them), then type code, creator, assignee, projects and createdAt.
 *
 * Cells are machine values: ISO dates (`YYYY-MM-DD` for date fields, full ISO instants
 * for datetimes and createdAt), plain numbers, list items joined with
 * {@link LIST_SEPARATOR}. A masked amount is an empty cell (`null`), never 0.
 */

/** How list values (references, projects) are joined into one cell. */
export const LIST_SEPARATOR = ' | ';

/** A cell: text, a plain number, or empty. */
export type ExportCell = string | number | null;

type Person = { username: string } | null;

/** The slice of a record row (as `streamRecords` reads it) the columns read. Amounts
 *  come only through the amounts door (`sum`/`hours`/`total` + `amountsMasked`). */
export interface ExportRecordRow {
  id: string;
  createdAt: Date;
  typeId: string;
  type: { code: string };
  creator: Person;
  assignee: Person;
  owner: Person;
  record: { id: string; title: string | null } | null;
  projects: { project: { code: string } }[];
  sum: number | null;
  hours: number | null;
  total: number | null;
  amountsMasked: boolean;
  [column: string]: unknown;
}

export interface ExportColumn {
  header: string;
  /** True for an amount column (sum/hours/total): masked readers get it empty. */
  amount: boolean;
  value: (row: ExportRecordRow) => ExportCell;
}

/** A type in the export, its layout parsed (`null` when it fails to parse). */
export interface ExportType {
  id: string;
  code: string;
  layout: Layout | null;
}

/** Headers of the fixed mixed-list columns (localised by the caller). */
export interface MixedHeaders {
  type: string;
  creator: string;
  assignee: string;
  projects: string;
  createdAt: string;
}

type LayoutField = Layout['fields'][number];

const isoDate = (v: unknown): string | null =>
  v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null;

const isoInstant = (v: unknown): string | null =>
  v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString() : null;

const PERSON_COLUMNS: Record<string, 'creator' | 'assignee' | 'owner'> = {
  creatorId: 'creator',
  assigneeId: 'assignee',
  ownerId: 'owner',
};

function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  return v === '' ? null : v;
}

/** The cell a layout field yields for a row. */
export function fieldCell(field: Pick<LayoutField, 'kind' | 'writeTo'>, row: ExportRecordRow) {
  const raw = row[field.writeTo];
  switch (field.kind) {
    case 'number': {
      if (isAmountColumn(field.writeTo) && row.amountsMasked) return null;
      if (raw === null || raw === undefined || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    case 'date':
      return isoDate(raw);
    case 'datetime':
      return isoInstant(raw);
    case 'list':
      return Array.isArray(raw)
        ? raw.filter((s): s is string => typeof s === 'string' && s !== '').join(LIST_SEPARATOR) ||
            null
        : null;
    case 'user': {
      const key = PERSON_COLUMNS[field.writeTo];
      return key ? ((row[key] as Person)?.username ?? null) : null;
    }
    case 'record':
      return row.record ? (row.record.title ?? row.record.id) : null;
    default:
      return text(raw);
  }
}

function layoutColumn(field: LayoutField): ExportColumn {
  return {
    header: field.label,
    amount: field.kind === 'number' && isAmountColumn(field.writeTo),
    value: (row) => fieldCell(field, row),
  };
}

// Creator and assignee are fixed columns of a mixed export already.
const FIXED_MIXED_COLUMNS = new Set(['creatorId', 'assigneeId']);

/** The columns of an export over `types` (every type the exported records belong to). */
export function exportColumns(types: ExportType[], headers: MixedHeaders): ExportColumn[] {
  // A file field stores nothing on the record, so it has no cell to export.
  if (types.length === 1) {
    return (types[0].layout?.fields ?? []).filter((f) => f.kind !== 'file').map(layoutColumn);
  }

  const layouts = types.map((t) => t.layout?.fields ?? []);
  const common = (layouts[0] ?? []).filter(
    (f) =>
      f.kind !== 'file' &&
      !FIXED_MIXED_COLUMNS.has(f.writeTo) &&
      layouts.every((fields) => fields.some((g) => g.writeTo === f.writeTo && g.kind === f.kind)),
  );
  return [
    ...common.map(layoutColumn),
    { header: headers.type, amount: false, value: (r) => r.type.code },
    { header: headers.creator, amount: false, value: (r) => r.creator?.username ?? null },
    { header: headers.assignee, amount: false, value: (r) => r.assignee?.username ?? null },
    {
      header: headers.projects,
      amount: false,
      value: (r) => r.projects.map((p) => p.project.code).join(LIST_SEPARATOR) || null,
    },
    { header: headers.createdAt, amount: false, value: (r) => isoInstant(r.createdAt) },
  ];
}

/** The header row. When some exported amounts are masked, each amount column's header
 *  carries `maskedNote` (e.g. "Sum (withheld where hidden)"): the file says so. */
export function headerRow(columns: ExportColumn[], maskedNote: string | null): string[] {
  return columns.map((c) => (c.amount && maskedNote ? `${c.header} (${maskedNote})` : c.header));
}

/** One data row. */
export function rowCells(columns: ExportColumn[], row: ExportRecordRow): ExportCell[] {
  return columns.map((c) => c.value(row));
}
