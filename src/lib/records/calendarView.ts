import type { CalendarEvent } from './calendar';

export const CALENDAR_VIEWS = ['dayGridMonth', 'timeGridWeek', 'timeGridDay'] as const;
export type CalendarViewName = (typeof CALENDAR_VIEWS)[number];

export const DEFAULT_CALENDAR_VIEW: CalendarViewName = 'dayGridMonth';

/** The last view and date a user looked at (LIT-30), remembered in `localStorage`. */
export interface StoredCalendarView {
  view: CalendarViewName;
  /** `YYYY-MM-DD`. */
  date: string;
}

/** The storage key, per user so two people on one browser keep their own place. */
export function calendarViewKey(userId: string): string {
  return `lit-crm:calendar:${userId}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Reads a stored value back; anything unknown or malformed is `null` (start from today). */
export function parseStoredView(raw: string | null): StoredCalendarView | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const { view, date } = value as Record<string, unknown>;
  if (typeof view !== 'string' || !(CALENDAR_VIEWS as readonly string[]).includes(view))
    return null;
  if (typeof date !== 'string' || !DATE.test(date) || Number.isNaN(new Date(date).getTime()))
    return null;
  return { view: view as CalendarViewName, date };
}

export function serializeView(view: StoredCalendarView): string {
  return JSON.stringify(view);
}

/** The `?start` value (and `allDay` flag) a click on an empty slot puts on the new-record URL.
 *  A date or datetime is a UTC wall-clock (see `fields/inputHelpers`), so the calendar runs in
 *  UTC and the slot's instant is the stored value. An all-day slot starts at midnight. */
export function newRecordSearch(typeId: string, slot: Date, allDay: boolean): string {
  const params = new URLSearchParams({ type: typeId, start: slot.toISOString() });
  if (allDay) params.set('allDay', '1');
  return `?${params.toString()}`;
}

/** Reads `?start&allDay` back on the new-record page; `null` when absent or unparsable. */
export function parseSlotPrefill(
  search: URLSearchParams,
): { start: string; allDay: boolean } | null {
  const raw = search.get('start');
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return { start: d.toISOString(), allDay: search.get('allDay') === '1' };
}

/** A FullCalendar event input from the endpoint's event (the version rides in `extendedProps`). */
export function toEventInput(e: CalendarEvent) {
  return {
    id: e.id,
    title: e.title,
    start: e.start,
    ...(e.end ? { end: e.end } : {}),
    allDay: e.allDay,
    color: e.color,
    editable: e.editable,
    extendedProps: { version: e.version, assigneeId: e.assigneeId },
  };
}

/** The message key a refused reschedule shows, by the endpoint's status. */
export function rescheduleRefusal(status: number): 'forbidden' | 'conflict' | 'generic' {
  if (status === 403) return 'forbidden';
  if (status === 409) return 'conflict';
  return 'generic';
}
