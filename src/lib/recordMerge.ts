/**
 * Field-level three-way merge for concurrent record edits (pure, no database).
 *
 * `base` is the record as the editor loaded it, `current` is what the database holds now,
 * `incoming` is what the editor submits (only the fields they send). A field the editor did
 * not change keeps the current value; a field only the editor changed is applied; a field
 * both changed to different values is a conflict. Extensions can import this to refuse stale
 * writes the same way core does.
 */

export type RecordFields = Record<string, unknown>;

export interface FieldConflict {
  field: string;
  /** Value the editor started from. */
  base: unknown;
  /** Value in the database now. */
  current: unknown;
  /** Value the editor wants to write. */
  incoming: unknown;
}

export type MergeResult =
  | { kind: 'deleted' }
  | { kind: 'merged'; merged: RecordFields }
  | { kind: 'conflict'; conflicts: FieldConflict[]; merged: RecordFields };

/** The version token of a record: its `updatedAt` as an ISO string (millisecond precision). */
export function recordVersion(updatedAt: Date): string {
  return updatedAt.toISOString();
}

function normalize(v: unknown): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(normalize);
  return v;
}

/** Equality for column values: dates by instant, arrays by element, undefined as null. */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/** Fields whose value is a set of ids: order and duplicates carry no meaning. */
const SET_FIELDS = new Set(['projectIds']);

function asSortedSet(v: unknown): unknown {
  return Array.isArray(v) ? [...new Set(v.map(String))].sort() : v;
}

/** {@link sameValue} per field: set-valued fields (`projectIds`) compare as sorted sets. */
export function sameFieldValue(field: string, a: unknown, b: unknown): boolean {
  return SET_FIELDS.has(field) ? sameValue(asSortedSet(a), asSortedSet(b)) : sameValue(a, b);
}

/**
 * Merge the editor's changes onto the current record. `current` null means the record is
 * gone. `merged` holds the fields to write: the editor's changes that do not clash (on
 * conflict, only those).
 */
export function mergeRecordChanges(
  base: RecordFields,
  current: RecordFields | null,
  incoming: RecordFields,
): MergeResult {
  if (current === null) return { kind: 'deleted' };
  const merged: RecordFields = {};
  const conflicts: FieldConflict[] = [];
  for (const field of Object.keys(incoming)) {
    const want = incoming[field];
    if (want === undefined) continue;
    if (sameFieldValue(field, want, base[field])) continue; // editor left it alone
    if (sameFieldValue(field, want, current[field])) continue; // already there
    if (sameFieldValue(field, current[field], base[field])) merged[field] = want;
    else conflicts.push({ field, base: base[field], current: current[field], incoming: want });
  }
  return conflicts.length ? { kind: 'conflict', conflicts, merged } : { kind: 'merged', merged };
}

/** Who last changed a record, when history knows. */
export interface LastEditor {
  userId: string | null;
  at: Date;
}

/**
 * Thrown when a write is based on a stale version and its changes clash with newer ones.
 * `current` is the record as stored now, `conflicts` the clashing fields, `lastEditor`
 * the last change in history (null when unknown). `deleted` means the record is gone.
 */
export class RecordConflictError extends Error {
  readonly current: RecordFields | null;
  readonly conflicts: FieldConflict[];
  readonly lastEditor: LastEditor | null;

  constructor(opts: {
    current: RecordFields | null;
    conflicts?: FieldConflict[];
    lastEditor?: LastEditor | null;
  }) {
    super(opts.current === null ? 'record deleted' : 'record changed by someone else');
    this.name = 'RecordConflictError';
    this.current = opts.current;
    this.conflicts = opts.conflicts ?? [];
    this.lastEditor = opts.lastEditor ?? null;
  }

  get deleted(): boolean {
    return this.current === null;
  }
}

/** Which side wins for a clashing field. */
export type ConflictPick = 'mine' | 'theirs';

/**
 * Turn the editor's per-field choices into a resubmittable form: `values` are the form values
 * to show (a field set to `theirs` takes the current value), `base` is the base to post with
 * the new version (a field set to `mine` rebases onto the current value so the next merge
 * treats it as the editor's change, not a clash). Fields without a pick default to `mine`.
 */
export function applyConflictPicks(
  values: RecordFields,
  base: RecordFields,
  conflicts: FieldConflict[],
  picks: Record<string, ConflictPick>,
): { values: RecordFields; base: RecordFields } {
  const nextValues = { ...values };
  const nextBase = { ...base };
  for (const c of conflicts) {
    if (picks[c.field] === 'theirs') nextValues[c.field] = c.current;
    else nextBase[c.field] = c.current;
  }
  return { values: nextValues, base: nextBase };
}
