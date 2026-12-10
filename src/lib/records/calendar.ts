/** One event of the calendar (LIT-30): a schedulable record the viewer can read. */
export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO instants. `end` is null for a point event. */
  start: string;
  end: string | null;
  allDay: boolean;
  assigneeId: string | null;
  /** First linked project's colour, else the type's. */
  color: string;
  /** The viewer may write the record (drag/resize allowed). */
  editable: boolean;
  /** The record's version, sent back with a reschedule so a stale drag never overwrites. */
  version: string;
}

export interface CalendarQuery {
  start: Date;
  end: Date;
  /** `undefined`: every assignee. */
  assigneeId?: string;
}

/** The longest window one request may ask for (a month grid plus padding, with room to spare). */
export const CALENDAR_MAX_WINDOW_DAYS = 100;

/** Parses `?start&end&assignee` (ISO instants). Returns null for a missing, unparsable, reversed
 *  or over-long window. */
export function parseCalendarQuery(params: URLSearchParams): CalendarQuery | null {
  const start = new Date(params.get('start') ?? '');
  const end = new Date(params.get('end') ?? '');
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) return null;
  if (end.getTime() - start.getTime() > CALENDAR_MAX_WINDOW_DAYS * 86_400_000) return null;
  const assignee = params.get('assignee')?.trim();
  return { start, end, ...(assignee ? { assigneeId: assignee } : {}) };
}
