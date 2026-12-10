import { presentFields, type RendererTypeInput } from '$lib/render/props';
import type { FormattedFieldValue } from '$lib/forms/format';

/** A layout column of the compact table view (LIT-22): one record column (`writeTo`)
 *  that every type in the list shows, labelled as the first type labels it. */
export interface TableColumn {
  writeTo: string;
  label: string;
}

/** The part of a type layout the table reads. */
export interface ColumnLayout {
  fields: ReadonlyArray<{ writeTo: string; label: string; kind?: string }>;
}

/** The table's layout columns for the types on screen: the columns every type's layout
 *  writes to (a mixed-type list shows only the common ones), in the first type's field
 *  order. A type without a usable layout has no columns, so it leaves none in common. */
export function tableColumns(layouts: ReadonlyArray<ColumnLayout | null>): TableColumn[] {
  if (layouts.length === 0) return [];
  const [first, ...rest] = layouts;
  const columns: TableColumn[] = [];
  for (const field of first?.fields ?? []) {
    if (field.kind === 'file' || columns.some((c) => c.writeTo === field.writeTo)) continue;
    if (rest.every((l) => l?.fields.some((f) => f.writeTo === field.writeTo))) {
      columns.push({ writeTo: field.writeTo, label: field.label });
    }
  }
  return columns;
}

/** The distinct types of `rows`, in order of first appearance. */
export function distinctTypes<T extends { id: string }>(rows: ReadonlyArray<{ type: T }>): T[] {
  const seen = new Map<string, T>();
  for (const row of rows) if (!seen.has(row.type.id)) seen.set(row.type.id, row.type);
  return [...seen.values()];
}

type CellRow = Parameters<typeof presentFields>[0];

/** One row's display value per layout column (`writeTo`), masked and with relation
 *  labels exactly as the list row shows them; empty columns are absent. */
export function tableCells(
  row: CellRow,
  type: RendererTypeInput,
): Record<string, NonNullable<FormattedFieldValue>> {
  const byId = Object.fromEntries(presentFields(row, type).map((f) => [f.id, f.value]));
  const out: Record<string, NonNullable<FormattedFieldValue>> = {};
  for (const f of type.layout?.fields ?? []) {
    const value = byId[f.id];
    if (value !== undefined && !(f.writeTo in out)) out[f.writeTo] = value;
  }
  return out;
}
