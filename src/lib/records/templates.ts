import { z } from 'zod';
import { isAmountColumn } from '$lib/fields/amounts';
import type { Layout } from '$lib/schemas/types';

/** Code of the built-in type whose records are templates (LIT-29). Created by migration
 *  (`lit_seed_system_types()`) and flagged `system`. */
export const RECORD_TEMPLATE_TYPE_CODE = 'record-template';

/** Longest template label honoured (characters). */
export const MAX_TEMPLATE_LABEL = 80;

/** A template label: trimmed, non-empty, at most {@link MAX_TEMPLATE_LABEL}; else null.
 *  Labels need not be unique. */
export function templateLabel(raw: string | null | undefined): string | null {
  const label = raw?.trim() ?? '';
  return label && label.length <= MAX_TEMPLATE_LABEL ? label : null;
}

/** Columns a snapshot never carries: who made or owns the record is not template data. */
const EXCLUDED_COLUMNS: readonly string[] = ['creatorId', 'ownerId'];

/** A JSON-safe field value (dates become ISO strings). */
type SnapshotValue = string | number | boolean | null | SnapshotValue[];

/** The stored form of a template: target type, field values keyed by the layout's `writeTo`
 *  column (never an amount column), and project links. */
export interface TemplateSnapshot {
  typeId: string;
  fields: Record<string, SnapshotValue>;
  projectIds: string[];
}

/** The amounts of the target layout, kept in the template record's own columns. */
export type TemplateAmounts = { sum?: number | null; hours?: number | null; total?: number | null };

const snapshotSchema = z.object({
  typeId: z.string().min(1),
  fields: z.record(z.string(), z.json()).default({}),
  projectIds: z.array(z.string()).default([]),
});

function jsonSafe(value: unknown): SnapshotValue | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (Array.isArray(value)) {
    return value.map((v) => jsonSafe(v)).filter((v): v is SnapshotValue => v !== undefined);
  }
  return undefined;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Record values -> what a template stores. `values` are keyed by column (the form's values).
 * Only columns the `layout` writes are kept; amount columns go to `amounts`, never into the
 * snapshot, so the amount door can mask them. No id, creator, owner, timestamps, version
 * or status ever enters it.
 */
export function buildTemplate(
  typeId: string,
  layout: Pick<Layout, 'fields'>,
  values: Record<string, unknown>,
  projectIds: readonly string[] = [],
): { snapshot: TemplateSnapshot; amounts: TemplateAmounts } {
  const fields: Record<string, SnapshotValue> = {};
  const amounts: TemplateAmounts = {};
  for (const f of layout.fields) {
    const col = f.writeTo;
    if (EXCLUDED_COLUMNS.includes(col)) continue;
    if (isAmountColumn(col)) {
      if (values[col] !== undefined) amounts[col as keyof TemplateAmounts] = num(values[col]);
      continue;
    }
    const v = jsonSafe(values[col]);
    if (v !== undefined) fields[col] = v;
  }
  return { snapshot: { typeId, fields, projectIds: [...new Set(projectIds)] }, amounts };
}

/** The snapshot stored in a template's `text`, or null when it is empty or malformed. */
export function parseTemplateSnapshot(text: string | null | undefined): TemplateSnapshot | null {
  if (!text) return null;
  try {
    const parsed = snapshotSchema.safeParse(JSON.parse(text));
    return parsed.success ? (parsed.data as TemplateSnapshot) : null;
  } catch {
    return null;
  }
}

/** The text a template record stores for a snapshot. */
export const serializeTemplateSnapshot = (s: TemplateSnapshot): string => JSON.stringify(s);

/**
 * Snapshot -> form prefill for `layout` (the target type's current layout). Fields the layout
 * no longer writes are dropped, as are projects the user cannot read (`readableProjectIds`),
 * and the amounts only fill amount columns the layout writes. A `null` amount (masked or
 * empty) prefills nothing.
 */
export function templatePrefill(
  snapshot: TemplateSnapshot,
  amounts: TemplateAmounts,
  layout: Pick<Layout, 'fields'>,
  readableProjectIds: ReadonlySet<string>,
): { values: Record<string, unknown>; projectIds: string[] } {
  const values: Record<string, unknown> = {};
  for (const f of layout.fields) {
    const col = f.writeTo;
    if (EXCLUDED_COLUMNS.includes(col) || col in values) continue;
    if (isAmountColumn(col)) {
      const v = amounts[col as keyof TemplateAmounts];
      if (v !== null && v !== undefined) values[col] = v;
    } else if (col in snapshot.fields) {
      values[col] = snapshot.fields[col];
    }
  }
  return { values, projectIds: snapshot.projectIds.filter((id) => readableProjectIds.has(id)) };
}
