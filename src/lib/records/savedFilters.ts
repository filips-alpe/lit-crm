import { AMOUNT_COLUMNS } from '$lib/fields/amounts';
import {
  DEFAULT_PAGE_SIZE,
  parseRecordListQuery,
  recordListParams,
  type AmountColumn,
  type PageSize,
  type RecordListQuery,
  type SortBy,
} from '$lib/records/listQuery';
import type { DateBasis, PeriodPreset } from '$lib/records/period';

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

function parseSaved(query: string): RecordListQuery {
  return parseRecordListQuery(new URL(`http://x/data?${query.replace(/^\?/, '')}`));
}

/** The relation ids a saved query names, for the server to resolve into labels. */
export interface SavedFilterRefs {
  typeIds: string[];
  projectIds: string[];
  userIds: string[];
}

export function savedFilterRefs(query: string): SavedFilterRefs {
  const q = parseSaved(query);
  return {
    typeIds: q.typeIds,
    projectIds: q.projectIds,
    userIds: [...new Set([q.creatorId, q.assigneeId].filter((id): id is string => !!id))],
  };
}

/** Labels for the ids the acting user may read; an id missing here shows as 'unknown'. */
export interface SavedFilterLabels {
  types: Record<string, string>;
  projects: Record<string, string>;
  users: Record<string, string>;
}

/** One readable part of a saved filter's summary. A `null` label is an id that no longer
 *  exists or that the user may not read. */
export type SavedFilterCriterion =
  | { kind: 'search' | 'id' | 'correspondent'; value: string }
  | { kind: 'period'; period: PeriodPreset; basis: DateBasis }
  | { kind: 'types' | 'projects'; labels: Array<string | null> }
  | { kind: 'creator' | 'assignee'; label: string | null }
  | { kind: 'text'; column: string; value: string }
  | { kind: 'amount'; column: AmountColumn; min: number | null; max: number | null }
  | { kind: 'deleted' }
  | { kind: 'sort'; by: SortBy; dir: 'old' | 'new' }
  | { kind: 'size'; value: PageSize };

/** The criteria of a saved query in display order, defaults left out. */
export function savedFilterCriteria(
  query: string,
  labels: SavedFilterLabels,
): SavedFilterCriterion[] {
  const q = parseSaved(query);
  const label = (map: Record<string, string>, id: string) => map[id] ?? null;
  const out: SavedFilterCriterion[] = [];
  if (q.search) out.push({ kind: 'search', value: q.search });
  if (q.period !== 'all') out.push({ kind: 'period', period: q.period, basis: q.dateBasis });
  if (q.id) out.push({ kind: 'id', value: q.id });
  if (q.typeIds.length)
    out.push({ kind: 'types', labels: q.typeIds.map((id) => label(labels.types, id)) });
  if (q.projectIds.length)
    out.push({ kind: 'projects', labels: q.projectIds.map((id) => label(labels.projects, id)) });
  if (q.creatorId) out.push({ kind: 'creator', label: label(labels.users, q.creatorId) });
  if (q.assigneeId) out.push({ kind: 'assignee', label: label(labels.users, q.assigneeId) });
  if (q.correspondent) out.push({ kind: 'correspondent', value: q.correspondent });
  for (const [column, value] of Object.entries(q.text)) out.push({ kind: 'text', column, value });
  for (const column of AMOUNT_COLUMNS) {
    const range = q.amounts[column];
    if (range) out.push({ kind: 'amount', column, ...range });
  }
  if (q.includeDeleted) out.push({ kind: 'deleted' });
  if (q.sort !== 'new' || q.sortBy !== 'createdAt')
    out.push({ kind: 'sort', by: q.sortBy, dir: q.sort });
  if (q.pageSize !== DEFAULT_PAGE_SIZE) out.push({ kind: 'size', value: q.pageSize });
  return out;
}
