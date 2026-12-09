import { AMOUNT_COLUMNS } from '$lib/fields/amounts';
import { HANDED_TO_PARAM } from './handOff';
import { TEXT_FILTER_COLUMNS, TEXT_PARAM_PREFIX, type RecordListFilters } from './listQuery';

/** URL params the search box owns. */
export const SEARCH_PARAMS: readonly string[] = ['q'];

/** URL params the filter panel owns (LIT-19 field filters). */
export const PANEL_PARAMS: readonly string[] = [
  'id',
  'type',
  'project',
  'creator',
  'assignee',
  ...TEXT_FILTER_COLUMNS.map((c) => TEXT_PARAM_PREFIX + c),
  ...AMOUNT_COLUMNS.flatMap((c) => [c, `${c}.min`, `${c}.max`]),
];

/** Params never carried over by a filter change: paging restarts and a one-off
 *  notice is not repeated. */
const TRANSIENT_PARAMS = ['page', HANDED_TO_PARAM];

/** The current URL's params a GET form must resend as hidden inputs so that
 *  submitting it only replaces the params the form owns. */
export function keptParams(url: URL, owned: readonly string[]): Array<[string, string]> {
  const drop = new Set([...owned, ...TRANSIENT_PARAMS]);
  return [...url.searchParams].filter(([key]) => !drop.has(key));
}

/** `url` with `overrides` applied (null/'' removes the param) and paging reset. */
export function hrefWith(url: URL, overrides: Record<string, string | null>): string {
  const next = new URL(url);
  for (const key of TRANSIENT_PARAMS) next.searchParams.delete(key);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null || value === '') next.searchParams.delete(key);
    else next.searchParams.set(key, value);
  }
  return next.pathname + next.search;
}

/** `url` without any filter-panel param, keeping search, period and view. */
export function clearPanelHref(url: URL): string {
  return hrefWith(url, Object.fromEntries(PANEL_PARAMS.map((k) => [k, null])));
}

/** How many filter-panel criteria are set (for the panel's badge and open state). */
export function activePanelFilters(filters: RecordListFilters): number {
  return (
    (filters.id ? 1 : 0) +
    (filters.typeIds.length > 1 ? 1 : 0) +
    (filters.projectIds.length > 0 ? 1 : 0) +
    (filters.creatorId ? 1 : 0) +
    (filters.assigneeId ? 1 : 0) +
    (filters.scheduled ? 1 : 0) +
    Object.keys(filters.text).length +
    Object.keys(filters.amounts).length
  );
}
