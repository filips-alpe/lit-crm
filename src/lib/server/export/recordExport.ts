import { prisma } from '$lib/prisma';
import { layoutSchema } from '$lib/schemas/types';
import { contextUserId, runAs } from '$lib/server/db/context';
import {
  countRecords,
  listRecordTotals,
  listRecordTypeIds,
  streamRecords,
  type ListRecordsOptions,
} from '$lib/server/repos/records';
import {
  exportColumns,
  headerRow,
  rowCells,
  type ExportCell,
  type ExportColumn,
  type ExportType,
  type MixedHeaders,
} from '$lib/records/export/columns';

/**
 * LIT-27: the record source of a list export. One parsed `/data` query in, the columns
 * and a lazy stream of rows out: the same WHERE and order as the list, read in keyset
 * pages through the scoped client (RLS, hidden and owned records, the amounts door).
 * Format writers (CSV, XLSX) only turn its cells into bytes; LIT-17 can reuse it.
 */

/** Most rows an export may carry; above it the export is refused before streaming. */
export const EXPORT_ROW_CAP = 20_000;
/** Records read per database round trip. */
export const EXPORT_BATCH_SIZE = 500;

export class ExportTooLargeError extends Error {
  constructor(
    readonly count: number,
    readonly cap: number,
  ) {
    super(`Export of ${count} records is above the cap of ${cap}`);
    this.name = 'ExportTooLargeError';
  }
}

export interface RecordExport {
  /** Records the export carries. */
  count: number;
  /** Of those, records whose amounts the reader may not see (exported empty). */
  masked: number;
  columns: ExportColumn[];
  /** The header row; `maskedNote` is added to amount headers when `masked > 0`. */
  header: (maskedNote: string) => string[];
  /** The data rows, in list order, read lazily page by page. */
  rows: () => AsyncGenerator<ExportCell[]>;
}

async function exportTypes(ids: string[]): Promise<ExportType[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.type.findMany({
    where: { id: { in: ids } },
    select: { id: true, code: true, layout: true },
    orderBy: { code: 'asc' },
  });
  return rows.map((t) => {
    const parsed = layoutSchema.safeParse(t.layout);
    return { id: t.id, code: t.code, layout: parsed.success ? parsed.data : null };
  });
}

/**
 * Plan the export of `options` (the list's filters and sort; paging is ignored) for the
 * acting user. Throws {@link ExportTooLargeError} above `cap`. The returned `rows()`
 * re-enters the acting user's context for every page, so it may be consumed after the
 * request handler returned (a streamed response body).
 */
export async function prepareRecordExport(
  options: ListRecordsOptions,
  headers: MixedHeaders,
  { cap = EXPORT_ROW_CAP, batchSize = EXPORT_BATCH_SIZE } = {},
): Promise<RecordExport> {
  const filters: ListRecordsOptions = { ...options, page: undefined, pageSize: undefined };
  const count = await countRecords(filters);
  if (count > cap) throw new ExportTooLargeError(count, cap);

  const typeIds =
    filters.typeIds?.length === 1 ? filters.typeIds : await listRecordTypeIds(filters);
  const columns = exportColumns(await exportTypes(typeIds), headers);
  const masked =
    count > 0 && columns.some((c) => c.amount) ? (await listRecordTotals(filters)).masked : 0;

  const uid = contextUserId();
  const step = <T>(fn: () => Promise<T>): Promise<T> => (uid === undefined ? fn() : runAs(uid, fn));

  return {
    count,
    masked,
    columns,
    header: (maskedNote) => headerRow(columns, masked > 0 ? maskedNote : null),
    rows: async function* () {
      const pages = streamRecords(filters, batchSize);
      for (;;) {
        const next = await step(() => pages.next());
        if (next.done) return;
        for (const row of next.value) yield rowCells(columns, row);
      }
    },
  };
}
