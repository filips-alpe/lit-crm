import { layoutSchema } from '$lib/schemas/types';
import { applyScheduleRules, isSchedulable, type ScheduleErrorKey } from '$lib/records/schedule';
import { recordVersion, RecordConflictError } from '$lib/recordMerge';
import { ForbiddenError } from '$lib/server/db/errors';
import { getRecordById, updateRecord } from '$lib/server/repos/records';

export interface RescheduleInput {
  id: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  /** The version the calendar loaded the event at. */
  expectedVersion: string;
}

export type RescheduleResult =
  | { ok: true; version: string; start: string; end: string | null; allDay: boolean }
  | { ok: false; reason: 'notFound' | 'forbidden' | 'notSchedulable' }
  | { ok: false; reason: 'invalid'; errors: Partial<Record<'start' | 'end', ScheduleErrorKey>> }
  | { ok: false; reason: 'conflict'; deleted: boolean; version: string | null };

/**
 * A drag/resize on the calendar (LIT-30): saves `start`/`end`/`allDay` through the normal repo
 * save, with the LIT-28 schedule rules and the version guard (so history records it like any
 * edit). `end` is only written when the type's layout owns that column. Refusals are values, not
 * throws, so the page can roll the event back with a message.
 */
export async function rescheduleRecord(input: RescheduleInput): Promise<RescheduleResult> {
  const record = await getRecordById(input.id);
  if (!record) return { ok: false, reason: 'notFound' };
  const layout = layoutSchema.safeParse(record.type.layout);
  if (!layout.success || !isSchedulable(layout.data) || record.status !== 'ACTIVE')
    return { ok: false, reason: 'notSchedulable' };
  if (!record.canWrite) return { ok: false, reason: 'forbidden' };

  const rules = applyScheduleRules(
    {
      start: input.start,
      end: input.end,
      assigneeId: record.assigneeId,
      allDay: input.allDay,
    },
    { assigneeField: 'start' },
  );
  // The assignee error is reported on `start` (a record with no assignee cannot be scheduled).
  const errors = { start: rules.errors.start, end: rules.errors.end };
  if (errors.start || errors.end) return { ok: false, reason: 'invalid', errors };

  const ownsEnd = layout.data.fields.some((f) => f.writeTo === 'end');
  const allDay = rules.values.allDay ?? false;
  try {
    const written = await updateRecord(
      record.id,
      { start: input.start, allDay, ...(ownsEnd ? { end: input.end } : {}) },
      { expectedVersion: input.expectedVersion },
    );
    const fresh = (await getRecordById(record.id)) ?? written;
    return {
      ok: true,
      version: recordVersion(fresh.updatedAt),
      start: (fresh.start ?? input.start).toISOString(),
      end: fresh.end ? fresh.end.toISOString() : null,
      allDay: fresh.allDay === true,
    };
  } catch (err) {
    if (err instanceof RecordConflictError)
      return {
        ok: false,
        reason: 'conflict',
        deleted: err.deleted,
        version:
          err.current && err.current.updatedAt instanceof Date
            ? recordVersion(err.current.updatedAt)
            : null,
      };
    if (err instanceof ForbiddenError) return { ok: false, reason: 'forbidden' };
    throw err;
  }
}
