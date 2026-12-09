import { parseRecordListQuery, recordListParams } from '$lib/records/listQuery';

/** Code of the built-in type whose records are saved filters (LIT-21). The type is
 *  created by migration (`lit_seed_system_types()`) and flagged `system`. */
export const SAVED_FILTER_TYPE_CODE = 'saved-filter';

/** Longest saved-filter name honoured (characters). */
export const MAX_SAVED_FILTER_NAME = 80;

/** A saved-filter name: trimmed, non-empty, at most {@link MAX_SAVED_FILTER_NAME}; else null. */
export function savedFilterName(raw: string | null | undefined): string | null {
  const name = raw?.trim() ?? '';
  return name && name.length <= MAX_SAVED_FILTER_NAME ? name : null;
}

/** The query a saved filter stores: the `/data` URL params, run through the list parser and
 *  its inverse so unknown or invalid params are dropped and defaults omitted. The page is
 *  never saved; everything else (filters, sort, page size) is. Accepts `?a=b` or `a=b`. */
export function savedFilterQuery(raw: string | URLSearchParams): string {
  const search = typeof raw === 'string' ? raw.replace(/^\?/, '') : raw.toString();
  const params = recordListParams(parseRecordListQuery(new URL(`http://x/data?${search}`)));
  params.delete('page');
  return params.toString();
}
