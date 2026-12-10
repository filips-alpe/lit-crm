import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listRecords } from '$lib/server/repos/records';
import { resolveListTypes } from '$lib/server/recordListTypes';
import {
  listRecordsOptions,
  parseRecordListQuery,
  projectRecordRows,
} from '$lib/records/listQuery';
import { withPrimaryImages } from '$lib/server/files/primary';

export const GET: RequestHandler = async (event) => {
  // A JSON endpoint: answer 401 rather than redirecting a fetch to the login page.
  if (!event.locals.user) return json({ error: 'unauthorized' }, { status: 401 });
  const query = parseRecordListQuery(event.url);
  const { typeIds } = await resolveListTypes(query);
  const result = await listRecords(listRecordsOptions(query, typeIds));

  const rows = await withPrimaryImages(projectRecordRows(result.rows));

  return json({ rows, total: result.total, page: result.page, pageSize: result.pageSize });
};
