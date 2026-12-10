import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { parseCalendarQuery } from '$lib/records/calendar';
import { listCalendarEvents } from '$lib/server/repos/calendar';

/** The calendar's events for a window (LIT-30): schedulable, ACTIVE, non-system records the
 *  signed-in user can read, with `editable` = they can write. */
export const GET: RequestHandler = async (event) => {
  // A JSON endpoint: answer 401 rather than redirecting a fetch to the login page.
  if (!event.locals.user) return json({ error: 'unauthorized' }, { status: 401 });
  const query = parseCalendarQuery(event.url.searchParams);
  if (!query) return json({ error: 'invalid window' }, { status: 400 });
  return json({ events: await listCalendarEvents(query) });
};
