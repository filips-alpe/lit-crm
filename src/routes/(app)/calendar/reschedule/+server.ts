import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { rescheduleRecord } from '$lib/server/calendarReschedule';

function parseDate(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A drag/resize on the calendar (LIT-30): body `{ id, start, end, allDay, version }`.
 *  200 with the stored values and new version, or a refusal the page rolls the event back on:
 *  400 invalid, 403 not writable, 404 gone, 409 changed by someone else. */
export const POST: RequestHandler = async (event) => {
  if (!event.locals.user) return json({ error: 'unauthorized' }, { status: 401 });
  const body: unknown = await event.request.json().catch(() => null);
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const start = parseDate(b.start);
  const end = b.end === null || b.end === undefined ? null : parseDate(b.end);
  if (typeof b.id !== 'string' || typeof b.version !== 'string' || !start)
    return json({ error: 'invalid' }, { status: 400 });
  if (b.end !== null && b.end !== undefined && !end)
    return json({ error: 'invalid' }, { status: 400 });

  const result = await rescheduleRecord({
    id: b.id,
    start,
    end,
    allDay: b.allDay === true,
    expectedVersion: b.version,
  });
  if (result.ok) return json(result);
  const status = {
    notFound: 404,
    forbidden: 403,
    notSchedulable: 400,
    invalid: 400,
    conflict: 409,
  }[result.reason];
  return json(result, { status });
};
