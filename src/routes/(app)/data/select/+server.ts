import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listRecordIds } from '$lib/server/repos/records';
import { resolveListTypes } from '$lib/server/recordListTypes';
import { listRecordsOptions, parseRecordListQuery } from '$lib/records/listQuery';
import { BULK_SELECT_CAP, type ResolvedSelection } from '$lib/records/selection';

/** "Select all N matching" (LIT-26): the ids of the records the current list query matches,
 *  in list order, capped. Same query parsing and WHERE as `/data`, so it never reaches a
 *  record the signed-in user cannot read. */
export const GET: RequestHandler = async (event) => {
  // A JSON endpoint: answer 401 rather than redirecting a fetch to the login page.
  if (!event.locals.user) return json({ error: 'unauthorized' }, { status: 401 });
  const query = parseRecordListQuery(event.url);
  const { typeIds } = await resolveListTypes(query);
  const { ids, total } = await listRecordIds(listRecordsOptions(query, typeIds), BULK_SELECT_CAP);
  const body: ResolvedSelection = {
    ids,
    total,
    cap: BULK_SELECT_CAP,
    truncated: total > ids.length,
  };
  return json(body);
};
