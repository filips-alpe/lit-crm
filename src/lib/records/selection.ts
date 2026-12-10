/**
 * List selection for bulk actions (LIT-26). Pure and shared by the page and the resolver
 * endpoint; the selection itself lives client-side (a set of ids), never in the session.
 */

/** "Select all N matching" resolves at most this many ids server-side. */
export const BULK_SELECT_CAP = 1000;

/** The list params that identify *which records* are listed (not how they are paged or
 *  shown): a selection is only meaningful for the query it was made under. */
export function selectionKey(search: string | URLSearchParams): string {
  const params = new URLSearchParams(search);
  params.delete('page');
  params.delete('view');
  params.delete('size');
  params.sort();
  return params.toString();
}

/** What `/data/select` answers. `ids` are in list order; `truncated` when `total > cap`. */
export interface ResolvedSelection {
  ids: string[];
  total: number;
  cap: number;
  truncated: boolean;
}

/** A new set with `id` added, or removed when already present. */
export function toggleId(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** A new set where every id of `ids` is selected, or all of them removed when they all were. */
export function toggleAll(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const next = new Set(selected);
  if (ids.length > 0 && ids.every((id) => next.has(id))) {
    for (const id of ids) next.delete(id);
  } else {
    for (const id of ids) next.add(id);
  }
  return next;
}
