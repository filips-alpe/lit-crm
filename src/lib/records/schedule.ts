import type { Layout } from '$lib/schemas/types';

/** A type is schedulable when its layout writes to `start` (no flag: the layout is the capability). */
export function isSchedulable(layout: Pick<Layout, 'fields'>): boolean {
  return layout.fields.some((f) => f.writeTo === 'start');
}

export type ScheduleInput = {
  start?: Date | string | null;
  end?: Date | string | null;
  assigneeId?: string | null;
  /** The all-day toggle, when the form has one. */
  allDay?: boolean | null;
};

export type ScheduleErrorKey = 'assigneeRequired' | 'endBeforeStart';
/** Which column each rule failure belongs to. */
export type ScheduleErrors = Partial<Record<'start' | 'end' | 'assigneeId', ScheduleErrorKey>>;

export type ScheduleResult = {
  errors: ScheduleErrors;
  /** Columns the rules decided: `end`/`allDay` are cleared (null) when `start` is. */
  values: { end?: Date | null; allDay?: boolean | null };
};

function toDate(v: Date | string | null | undefined): Date | null {
  if (v === null || v === undefined || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Times are entered and stored as UTC wall-clock, so "00:00" is read off the UTC clock. */
function isMidnight(d: Date): boolean {
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
}

/**
 * The schedule rules for a schedulable type (pure; the record form and the server action share
 * them): `start` needs an assignee; `end` may not precede `start`; a 00:00 start or the all-day
 * toggle sets `allDay`; no `start` clears `end` and `allDay`.
 * `assigneeField` is where an assignee error shows: the assignee column when the layout has it,
 * otherwise the start field.
 */
export function applyScheduleRules(
  input: ScheduleInput,
  opts: { assigneeField: 'assigneeId' | 'start' } = { assigneeField: 'assigneeId' },
): ScheduleResult {
  const start = toDate(input.start);
  if (!start) return { errors: {}, values: { end: null, allDay: null } };

  const errors: ScheduleErrors = {};
  if (!input.assigneeId) errors[opts.assigneeField] = 'assigneeRequired';
  const end = toDate(input.end);
  if (end && end.getTime() < start.getTime()) errors.end = 'endBeforeStart';
  return { errors, values: { allDay: input.allDay === true || isMidnight(start) } };
}

export type ScheduleState = 'upcoming' | 'overdue' | null;

/** `start` still ahead of `now` is upcoming, behind it overdue, no `start` is none. */
export function scheduleState(
  start: Date | string | null | undefined,
  now: Date = new Date(),
): ScheduleState {
  const d = toDate(start);
  if (!d) return null;
  return d.getTime() < now.getTime() ? 'overdue' : 'upcoming';
}
