import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listProjectHistory } from '$lib/server/repos/history';

/**
 * Older history of one project: `GET /projects/[id]/history?before=<cursor>`, the same
 * `{ entries, nextBefore }` page the project page ships first. The database decides what the
 * user may see.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return json({ error: 'unauthorized' }, { status: 401 });
  const before = url.searchParams.get('before');
  if (before !== null && (!/^\d{1,19}$/.test(before) || BigInt(before) > 9223372036854775807n)) {
    return json({ error: 'invalid before' }, { status: 400 });
  }
  return json(await listProjectHistory(params.id, { beforeId: before }));
};
