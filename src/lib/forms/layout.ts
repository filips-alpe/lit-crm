import { z, type ZodTypeAny } from 'zod';
import { getFieldType } from '$lib/fields/registry';
import type { FIELD_KINDS, Layout, ProjectRule } from '$lib/schemas/types';
import * as m from '$lib/paraglide/messages.js';
import { isSchedulable } from '$lib/records/schedule';

export type FieldKind = (typeof FIELD_KINDS)[number];
export type FormLayout = Layout;
export type LayoutField = Layout['fields'][number];

export function defaultsFromLayout(layout: FormLayout): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of layout.fields) {
    if (f.kind === 'file' || out[f.writeTo] !== undefined) continue;
    if (f.kind === 'list') {
      out[f.writeTo] = f.defaultValue ?? [];
    } else if (f.defaultValue !== undefined) {
      out[f.writeTo] = f.defaultValue;
    }
  }
  return out;
}

export function buildLayoutSchema(layout: FormLayout) {
  const shape: Record<string, ZodTypeAny> = {};
  for (const f of layout.fields) {
    // A file field stores nothing on the record: its files are child records (LIT-31).
    if (f.kind === 'file' || shape[f.writeTo]) continue;
    let s = getFieldType(f.kind).schema();
    if (f.required) {
      // A required field must actually hold something: '' and [] are empty.
      s = s.refine((v) => v !== '' && !(Array.isArray(v) && v.length === 0), {
        error: () => m.good_minor_gull_buzz(),
      });
    } else {
      s = s.optional();
    }
    shape[f.writeTo] = s;
  }
  return z.object(shape);
}

/** The message for a project selection of `count` that breaks `rule`, or null when it fits. */
export function projectRuleError(rule: ProjectRule | undefined, count: number): string | null {
  if (rule === 'required' && count === 0) return m.large_full_haddock_endure();
  if (rule === 'exactlyOne' && count !== 1) return m.born_active_bumblebee_walk();
  return null;
}

/** The messages superforms holds for an array field: a plain list, or the array-level
 *  `_errors` of its nested error object. */
export function arrayFieldErrors(e: unknown): string[] {
  if (Array.isArray(e)) return e.filter((x): x is string => typeof x === 'string');
  if (e && typeof e === 'object' && '_errors' in e) return arrayFieldErrors(e._errors);
  return [];
}

/** The universal project multiselect, checked against the type's project rule. A missing key
 *  is read as an empty selection and still checked (`prefault` runs the default through it). */
function projectIdsSchema(rule: ProjectRule | undefined) {
  return z
    .array(z.string())
    .superRefine((ids, ctx) => {
      const error = projectRuleError(rule, ids.length);
      if (error) ctx.addIssue({ code: 'custom', message: error });
    })
    .prefault([]);
}

/** The full record-form schema: the type's layout fields plus the universal
 *  project multiselect (`projectIds`), which lives on every record form
 *  regardless of type, defaults to an empty selection and follows the layout's
 *  `projects` rule. */
export function buildRecordFormSchema(layout: FormLayout) {
  return buildLayoutSchema(layout).extend({
    projectIds: projectIdsSchema(layout.projects),
    // LIT-28: a schedulable type's form carries the all-day toggle (not a layout field).
    ...(isSchedulable(layout) ? { allDay: z.boolean().default(false) } : {}),
  });
}

/** The edit form: the record form plus the concurrency token the editor loaded (`_version`, the
 *  record's `recordVersion`) and the values they started from (`_base`, JSON). Both ride along
 *  in the posted form so the save can refuse or merge a stale write. */
export function buildRecordEditSchema(layout: FormLayout) {
  return buildRecordFormSchema(layout).extend({
    _version: z.string().optional(),
    _base: z.string().optional(),
  });
}

/** The loaded values as the editor's base: the layout columns and the project ids, as JSON. */
export function editBaseJson(values: Record<string, unknown>): string {
  const base = { ...values };
  delete base._version;
  delete base._base;
  return JSON.stringify(base);
}

/** Form defaults for a new record: layout defaults plus an empty project list. */
export function recordFormDefaults(layout: FormLayout): Record<string, unknown> {
  return {
    ...defaultsFromLayout(layout),
    projectIds: [],
    ...(isSchedulable(layout) ? { allDay: false } : {}),
  };
}

export function toSaveInput(layout: FormLayout, data: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  const seen = new Set<string>();
  for (const f of layout.fields) {
    if (seen.has(f.writeTo)) continue;
    seen.add(f.writeTo);
    if (data[f.writeTo] !== undefined) out[f.writeTo] = data[f.writeTo];
  }
  // The all-day toggle of a schedulable form; the schedule rules decide the stored value.
  if (isSchedulable(layout) && typeof data.allDay === 'boolean') out.allDay = data.allDay;
  return out;
}

/**
 * Seed a form from an existing record — the read counterpart of {@link toSaveInput}.
 * Reads each field's `writeTo` column off the record; list fields fall back to `[]`,
 * and empty (null/undefined) columns are omitted so optional inputs render blank.
 * Dates pass through as-is; the scalar input formats them for display.
 */
export function valuesFromRecord(
  layout: FormLayout,
  record: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of layout.fields) {
    if (out[f.writeTo] !== undefined) continue;
    const raw = record[f.writeTo];
    if (f.kind === 'list') {
      out[f.writeTo] = Array.isArray(raw) ? raw : [];
    } else if (raw !== null && raw !== undefined) {
      out[f.writeTo] = raw;
    }
  }
  if (isSchedulable(layout)) out.allDay = record.allDay === true;
  return out;
}

/** Superforms id for a record's detail form. Same-layout forms otherwise share
 *  a schema-derived id, which collides when one detail replaces another. */
export function recordFormId(recordId: string): string {
  return `record-${recordId}`;
}
