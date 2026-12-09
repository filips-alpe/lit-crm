/** Server-rendered times use this zone until the client hydrates and switches to the browser's. */
export const SSR_TIME_ZONE = 'Europe/Riga';

/** The zone to format in: the browser's once running there, `Europe/Riga` during SSR. */
export function displayTimeZone(): string {
  if (typeof window === 'undefined') return SSR_TIME_ZONE;
  return Intl.DateTimeFormat().resolvedOptions().timeZone || SSR_TIME_ZONE;
}

/** A stored (UTC) instant formatted for display in `timeZone` (default: the display zone).
 *  All-day values show the date only. Invalid or empty input gives ''. */
export function formatScheduled(
  value: Date | string | null | undefined,
  opts: { allDay?: boolean | null; locale?: string; timeZone?: string } = {},
): string {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const timeZone = opts.timeZone ?? displayTimeZone();
  // An all-day date is a calendar day, not an instant: read it on the UTC clock it was stored on.
  if (opts.allDay) {
    return new Intl.DateTimeFormat(opts.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
  }
  return new Intl.DateTimeFormat(opts.locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(d);
}
