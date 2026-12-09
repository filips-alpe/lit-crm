import type { RequestHandler } from './$types';
import { m } from '$lib/paraglide/messages.js';
import { getLocale } from '$lib/paraglide/runtime.js';
import { resolveListTypes } from '$lib/server/recordListTypes';
import { listRecordsOptions, parseRecordListQuery } from '$lib/records/listQuery';
import { csvChunks, csvDelimiter } from '$lib/records/export/csv';
import { isExportFormat, type ExportFormat } from '$lib/records/export/limits';
import { ExportTooLargeError, prepareRecordExport } from '$lib/server/export/recordExport';
import { textStream, xlsxStream } from '$lib/server/export/streams';

/**
 * LIT-27: `/data/export?<list params>&format=csv|xlsx` streams the records the list at
 * the same params shows (filters and sort; paging ignored), as the signed-in user sees
 * them. Above the row cap it answers 413 before streaming anything.
 */

const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' },
  });

export const GET: RequestHandler = async ({ url, locals }) => {
  if (!locals.user) return text('unauthorized', 401);
  const format = url.searchParams.get('format');
  if (!isExportFormat(format)) return text(m.main_civil_opossum_wish(), 400);

  const query = parseRecordListQuery(url);
  const { typeIds } = await resolveListTypes(query);
  let plan;
  try {
    plan = await prepareRecordExport(listRecordsOptions(query, typeIds), {
      type: m.grand_curly_mayfly_sew(),
      creator: m.key_sea_seal_slide(),
      assignee: m.agent_crazy_rook_greet(),
      projects: m.mellow_vexed_liger_aspire(),
      createdAt: m.fuzzy_stale_jackdaw_hush(),
    });
  } catch (e) {
    if (e instanceof ExportTooLargeError)
      return text(m.zesty_last_larva_cheer({ cap: e.cap, count: e.count }), 413);
    throw e;
  }

  const header = plan.header(m.front_dry_fireant_hack({ masked: plan.masked }));
  const body =
    format === 'csv'
      ? textStream(csvChunks(header, plan.rows(), csvDelimiter(getLocale())))
      : xlsxStream(m.tame_short_weasel_compose(), header, plan.rows());
  const filename = `records-${new Date().toISOString().slice(0, 10)}.${format}`;

  return new Response(body, {
    headers: {
      'content-type': CONTENT_TYPE[format],
      'content-disposition': `attachment; filename="${filename}"`,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
};
