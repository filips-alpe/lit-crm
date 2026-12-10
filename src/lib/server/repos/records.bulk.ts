import { ownerFallback, prisma } from '$lib/prisma';
import { getFieldType } from '$lib/fields/registry';
import { layoutSchema, type Layout } from '$lib/schemas/types';
import { projectRuleError } from '$lib/forms/layout';
import { recordVersion, RecordConflictError } from '$lib/recordMerge';
import { ForbiddenError } from '$lib/server/db/errors';
import { contextUserId } from '$lib/server/db/context';
import { recordAccess } from '$lib/server/db/amounts';
import {
  createRecord,
  deactivateRecord,
  restoreRecord,
  updateRecord,
  type UpdateRecordInput,
} from './records';

/**
 * Bulk actions (LIT-26). Every action applies its change record by record through the normal repo
 * functions (RLS, version guard, history per record), each record in ONE Prisma operation, so a
 * record is either changed completely or not at all. The result lists what worked and, per
 * record, why the rest did not.
 */
export type BulkFailureReason = 'forbidden' | 'validation' | 'conflict' | 'not_found';
export interface BulkFailure {
  id: string;
  reason: BulkFailureReason;
}
export interface BulkResult {
  ok: string[];
  failed: BulkFailure[];
}
export interface DuplicateResult extends BulkResult {
  /** The new record made for each source that worked. */
  created: { sourceId: string; id: string }[];
}

/** The whole request is unusable (mixed types, a field outside the layout, a bad value…):
 *  nothing is attempted. Per-record problems are `failed` entries instead. */
export class BulkInputError extends Error {
  constructor(
    readonly code:
      | 'empty'
      | 'mixedTypes'
      | 'noLayout'
      | 'unknownField'
      | 'notTextField'
      | 'invalidValue'
      | 'projectNotFound',
  ) {
    super(`Bulk action refused: ${code}`);
    this.name = 'BulkInputError';
  }
}

/** Per-request cap, the same as the selection cap on the list. */
export const BULK_MAX = 1000;

const TEXT_KINDS = new Set(['text', 'markdown']);

export const FIELD_EDIT_MODES = ['set', 'prepend', 'append', 'replace'] as const;
export type FieldEditMode = (typeof FIELD_EDIT_MODES)[number];

export type FieldEditInput =
  | { mode: 'set' | 'prepend' | 'append'; value: string }
  | { mode: 'replace'; find: string; value: string };

function uniqueIds(ids: string[]): string[] {
  const unique = [...new Set(ids)];
  if (!unique.length) throw new BulkInputError('empty');
  return unique.slice(0, BULK_MAX);
}

/** Run `fn` on each id, sorting the outcome into the result. A record that cannot be read by
 *  the acting user comes back as `not_found` (to them it does not exist). */
async function eachRecord<T extends { id: string }>(
  ids: string[],
  rows: Map<string, T>,
  fn: (row: T) => Promise<void>,
): Promise<BulkResult> {
  const result: BulkResult = { ok: [], failed: [] };
  for (const id of ids) {
    const row = rows.get(id);
    if (!row) {
      result.failed.push({ id, reason: 'not_found' });
      continue;
    }
    try {
      await fn(row);
      result.ok.push(id);
    } catch (e) {
      result.failed.push({ id, reason: failureOf(e) });
    }
  }
  return result;
}

class RecordValidationError extends Error {}

function failureOf(e: unknown): BulkFailureReason {
  if (e instanceof ForbiddenError) return 'forbidden';
  if (e instanceof RecordConflictError) return 'conflict';
  if (e instanceof RecordValidationError) return 'validation';
  throw e;
}

function parseLayout(raw: unknown): Layout | null {
  const parsed = layoutSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Set / prepend / append / replace a value on one text field of a single type's layout. The
 * resulting text is validated by the field's own schema per record (a long value can fit one
 * record and overflow another). `replace` swaps every occurrence of `find`; a record without it
 * is left as it is and counts as done.
 */
export async function bulkEditField(
  ids: string[],
  fieldId: string,
  edit: FieldEditInput,
): Promise<BulkResult> {
  const wanted = uniqueIds(ids);
  const rows = await prisma.record.findMany({
    where: { id: { in: wanted } },
    select: {
      id: true,
      typeId: true,
      updatedAt: true,
      note: true,
      title: true,
      description: true,
      text: true,
      unit: true,
      from: true,
      to: true,
      footNote: true,
      type: { select: { layout: true } },
    },
  });
  const find = edit.mode === 'replace' ? edit.find : '';
  if (edit.mode === 'replace' && find === '') throw new BulkInputError('invalidValue');

  const typeIds = new Set(rows.map((r) => r.typeId));
  if (typeIds.size > 1) throw new BulkInputError('mixedTypes');
  const layout = rows[0] ? parseLayout(rows[0].type.layout) : null;
  if (rows[0] && !layout) throw new BulkInputError('noLayout');
  const field = layout?.fields.find((f) => f.id === fieldId);
  if (rows[0] && !field) throw new BulkInputError('unknownField');
  if (field && !TEXT_KINDS.has(field.kind)) throw new BulkInputError('notTextField');

  const byId = new Map(rows.map((r) => [r.id, r]));
  const column = field?.writeTo as keyof (typeof rows)[number] | undefined;
  const schema = field ? getFieldType(field.kind).schema() : null;
  return eachRecord(wanted, byId, async (row) => {
    if (!column || !schema) return;
    const current = (row[column] as string | null) ?? '';
    const next =
      edit.mode === 'set'
        ? edit.value
        : edit.mode === 'prepend'
          ? edit.value + current
          : edit.mode === 'append'
            ? current + edit.value
            : current.split(find).join(edit.value);
    if (next === current) return;
    if (!schema.safeParse(next).success) throw new RecordValidationError();
    await updateRecord(row.id, { [column]: next } as UpdateRecordInput, {
      expectedVersion: recordVersion(row.updatedAt),
    });
  });
}

/**
 * Add a project to, or remove it from, each record, by the existing link rules: the record's
 * WRITE and the right to use the project (a refusal is `forbidden`), and the type's project
 * rule (`required` / `exactlyOne`), whose breach is `validation`.
 */
export async function bulkProject(
  ids: string[],
  projectId: string,
  action: 'add' | 'remove',
): Promise<BulkResult> {
  const wanted = uniqueIds(ids);
  // A project the user cannot see does not exist for them (its links are invisible too).
  const found = await prisma.project.count({
    where: { id: projectId, ...(action === 'add' ? { status: 'ACTIVE' as const } : {}) },
  });
  if (!found) throw new BulkInputError('projectNotFound');
  const rows = await prisma.record.findMany({
    where: { id: { in: wanted } },
    select: {
      id: true,
      updatedAt: true,
      projects: { select: { projectId: true } },
      type: { select: { layout: true } },
    },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return eachRecord(wanted, byId, async (row) => {
    const have = row.projects.map((l) => l.projectId);
    const next =
      action === 'add' ? [...new Set([...have, projectId])] : have.filter((p) => p !== projectId);
    if (next.length === have.length) return; // nothing to change
    const rule = parseLayout(row.type.layout)?.projects;
    if (projectRuleError(rule, next.length)) throw new RecordValidationError();
    await updateRecord(
      row.id,
      { projectIds: next },
      { expectedVersion: recordVersion(row.updatedAt) },
    );
  });
}

/** Deactivate (LIT-23 soft delete) each record the acting user may write. */
export async function bulkDeactivate(ids: string[]): Promise<BulkResult> {
  return bulkStatus(ids, 'INACTIVE');
}

/** Restore each inactive record the acting user may write. */
export async function bulkRestore(ids: string[]): Promise<BulkResult> {
  return bulkStatus(ids, 'ACTIVE');
}

async function bulkStatus(ids: string[], to: 'ACTIVE' | 'INACTIVE'): Promise<BulkResult> {
  const wanted = uniqueIds(ids);
  const rows = await prisma.record.findMany({
    where: { id: { in: wanted } },
    select: { id: true, status: true, updatedAt: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return eachRecord(wanted, byId, async (row) => {
    if (row.status === to) return;
    const options = { expectedVersion: recordVersion(row.updatedAt) };
    await (to === 'INACTIVE' ? deactivateRecord(row.id, options) : restoreRecord(row.id, options));
  });
}

const DUPLICATE_SKIP = new Set(['creatorId', 'ownerId']);
const AMOUNTS = new Set(['sum', 'hours', 'total']);

/**
 * Copy records (one or many) into new records created by the acting user: the layout's fields and
 * the project links they may use. A new `createdAt`, no history, no owner (`ownerId` is not
 * copied, the copy is the copier's own), and amounts only when the copier may see them.
 */
export async function duplicateRecords(ids: string[]): Promise<DuplicateResult> {
  const wanted = uniqueIds(ids);
  const me = contextUserId();
  const rows = await prisma.record.findMany({
    where: { id: { in: wanted } },
    include: { projects: { select: { projectId: true } }, type: { select: { layout: true } } },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const access = await recordAccess(rows.map((r) => r.id));
  const linkable = ownerFallback()
    ? null
    : new Set(
        (await prisma.$queryRaw<{ id: string }[]>`SELECT lit_project_ids('link') AS id`).map(
          (r) => r.id,
        ),
      );
  const created: DuplicateResult['created'] = [];
  const result = await eachRecord(wanted, byId, async (row) => {
    const layout = parseLayout(row.type.layout);
    const seen = access.get(row.id);
    const target: Record<string, unknown> = {};
    const source = row as unknown as Record<string, unknown>;
    for (const field of layout?.fields ?? []) {
      const col = field.writeTo;
      if (DUPLICATE_SKIP.has(col)) continue;
      if (AMOUNTS.has(col)) {
        if (seen && !seen.amountsMasked) target[col] = seen[col as 'sum' | 'hours' | 'total'];
        continue;
      }
      if (source[col] == null) continue;
      target[col] = source[col];
      if (col === 'start' || col === 'end') target.allDay = row.allDay;
    }
    if (typeof me === 'string') target.creatorId = me;
    const projectIds = row.projects
      .map((l) => l.projectId)
      .filter((p) => !linkable || linkable.has(p));
    if (projectIds.length) target.projectIds = projectIds;
    const copy = await createRecord({ ...(target as UpdateRecordInput), typeId: row.typeId });
    created.push({ sourceId: row.id, id: copy.id });
  });
  return { ...result, created };
}
