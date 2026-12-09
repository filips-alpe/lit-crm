import type { FieldConflict } from '$lib/recordMerge';

/** One clashing field as the conflict screen shows it. */
export interface ConflictFieldView extends FieldConflict {
  label: string;
}

/** Form message sent back (HTTP 409) when a save clashes with a newer change. */
export interface RecordConflictMessage {
  /** True when the record is gone: nothing to pick, the typed input is only kept. */
  deleted: boolean;
  /** The record's version now; resubmit with it once the clashes are resolved. */
  version: string | null;
  fields: ConflictFieldView[];
}
