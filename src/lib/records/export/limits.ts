/** LIT-27: most rows an export may carry; above it the export is refused before
 *  streaming. Shared by the server (the refusal) and the page (the disabled menu). */
export const EXPORT_ROW_CAP = 20_000;

export const EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const isExportFormat = (v: string | null): v is ExportFormat =>
  (EXPORT_FORMATS as readonly (string | null)[]).includes(v);

/** The `/data/export` query for the list at `search`: the same list params (paging and
 *  any previous format dropped) plus `format`. */
export function exportSearch(search: URLSearchParams, format: ExportFormat): string {
  const params = new URLSearchParams(search);
  params.delete('page');
  params.delete('format');
  params.set('format', format);
  return `?${params}`;
}
