import { layoutSchema, type Layout } from '$lib/schemas/types';
import { FIELD_LIMITS, FIELD_TYPES } from '$lib/fields/registry';
import { AMOUNT_COLUMNS } from '$lib/fields/amounts';
import { DATE_BASES, PERIOD_PRESETS, type DateBasis, type PeriodPreset } from './period';

/** The text columns a per-column "contains" filter may target: every column a
 *  text or markdown field can write to (from the field registry, so new text
 *  columns such as `footNote` join automatically). */
export const TEXT_FILTER_COLUMNS: readonly string[] = [
  ...new Set([...FIELD_TYPES.text.columns, ...FIELD_TYPES.markdown.columns]),
];

export type AmountColumn = (typeof AMOUNT_COLUMNS)[number];

/** An inclusive amount range; `min === max` is an exact match. */
export interface AmountRange {
  min: number | null;
  max: number | null;
}

/** The record-list filters, shared by the list, its JSON endpoint, the prev/next
 *  neighbours and (LIT-22) the totals: everything but paging and sort order. */
export interface RecordListFilters {
  includeDeleted: boolean;
  typeIds: string[];
  correspondent: string | null;
  /** Free-text search: every whitespace-separated word must match somewhere. */
  search: string | null;
  period: PeriodPreset;
  dateBasis: DateBasis;
  id: string | null;
  projectIds: string[];
  creatorId: string | null;
  assigneeId: string | null;
  /** Only records with a scheduled `start` (LIT-28 reminders). */
  scheduled: boolean;
  /** Case-insensitive "contains" per text column (keys from {@link TEXT_FILTER_COLUMNS}). */
  text: Record<string, string>;
  amounts: Partial<Record<AmountColumn, AmountRange>>;
}

/** The filter/sort params the `/data` list page and its `/data/records` JSON
 *  endpoint both read off the URL, parsed the same way so the two views of
 *  the list never drift apart. */
export interface RecordListQuery extends RecordListFilters {
  page: number;
  /** Direction: `new` (descending, the default) or `old` (ascending). */
  sort: 'old' | 'new';
  /** The date the list is ordered by: the record's own `date` or when it was added. */
  sortBy: SortBy;
  pageSize: PageSize;
}

/** What the list can be ordered by (LIT-22); `createdAt` is the default. */
export const SORT_BYS = ['createdAt', 'date'] as const;
export type SortBy = (typeof SORT_BYS)[number];

/** The page sizes the list offers (LIT-22); the first is the default. */
export const PAGE_SIZES = [25, 50, 100, 250] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = PAGE_SIZES[0];

function parsePageSize(raw: string | null): PageSize {
  const n = Number(raw);
  return (PAGE_SIZES as readonly number[]).includes(n) ? (n as PageSize) : DEFAULT_PAGE_SIZE;
}

/** Highest page number honoured; anything beyond falls back to page 1. */
export const MAX_PAGE = 10_000;
/** Longest correspondent filter honoured (characters). */
export const MAX_CORRESPONDENT_LENGTH = 100;
/** Longest search / text-contains filter honoured (characters). */
export const MAX_SEARCH_LENGTH = 200;
/** Most ids honoured in a multi-value filter (types, projects). */
export const MAX_FILTER_IDS = 50;

/** URL param names, so the UI and tests never spell them differently. */
export const TEXT_PARAM_PREFIX = 'f.';
const amountParam = (col: AmountColumn, bound?: 'min' | 'max') => (bound ? `${col}.${bound}` : col);

function parsePage(raw: string | null): number {
  const page = Number(raw ?? '1');
  return Number.isSafeInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1;
}

function parseText(raw: string | null, max: number): string | null {
  return raw?.trim().slice(0, max) || null;
}

function parseId(raw: string | null): string | null {
  const id = raw?.trim();
  return id && id.length <= FIELD_LIMITS.id ? id : null;
}

function parseIds(raw: string[]): string[] {
  const ids = raw.map((r) => parseId(r)).filter((id): id is string => id !== null);
  return [...new Set(ids)].slice(0, MAX_FILTER_IDS);
}

function parseAmount(raw: string | null): number | null {
  if (raw === null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(n) <= FIELD_LIMITS.numberMax ? n : null;
}

function parseAmountRange(params: URLSearchParams, col: AmountColumn): AmountRange | null {
  const exact = parseAmount(params.get(amountParam(col)));
  if (exact !== null) return { min: exact, max: exact };
  const min = parseAmount(params.get(amountParam(col, 'min')));
  const max = parseAmount(params.get(amountParam(col, 'max')));
  return min === null && max === null ? null : { min, max };
}

function oneOf<T extends string>(values: readonly T[], raw: string | null, fallback: T): T {
  return (values as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
}

export function parseRecordListQuery(url: URL): RecordListQuery {
  const p = url.searchParams;
  const text: Record<string, string> = {};
  for (const col of TEXT_FILTER_COLUMNS) {
    const value = parseText(p.get(TEXT_PARAM_PREFIX + col), MAX_SEARCH_LENGTH);
    if (value) text[col] = value;
  }
  const amounts: Partial<Record<AmountColumn, AmountRange>> = {};
  for (const col of AMOUNT_COLUMNS) {
    const range = parseAmountRange(p, col);
    if (range) amounts[col] = range;
  }
  return {
    page: parsePage(p.get('page')),
    includeDeleted: p.get('deleted') === '1',
    sort: p.get('sort') === 'old' ? 'old' : 'new',
    sortBy: p.get('by') === 'date' ? 'date' : 'createdAt',
    pageSize: parsePageSize(p.get('size')),
    typeIds: parseIds(p.getAll('type')),
    correspondent: parseText(p.get('correspondent'), MAX_CORRESPONDENT_LENGTH),
    search: parseText(p.get('q'), MAX_SEARCH_LENGTH),
    period: oneOf(PERIOD_PRESETS, p.get('period'), 'all'),
    dateBasis: oneOf(DATE_BASES, p.get('basis'), 'date'),
    id: parseId(p.get('id')),
    projectIds: parseIds(p.getAll('project')),
    creatorId: parseId(p.get('creator')),
    assigneeId: parseId(p.get('assignee')),
    scheduled: p.get('scheduled') === '1',
    text,
    amounts,
  };
}

/** The `listRecords` options for a parsed query. `/data` overrides `typeIds` with
 *  the ids of the type rows it actually found. */
export function listRecordsOptions(
  query: RecordListQuery,
  typeIds: string[] = query.typeIds,
): ListQueryOptions {
  const { page, sort, sortBy, pageSize, ...filters } = query;
  return {
    ...filters,
    typeIds,
    page,
    pageSize,
    sortBy,
    sortDir: sort === 'old' ? 'asc' : 'desc',
  };
}

/** What `listRecords` takes from a parsed query: the filters plus paging/sort. */
export type ListQueryOptions = Partial<RecordListFilters> & {
  page?: number;
  pageSize?: number;
  sortBy?: SortBy;
  sortDir?: 'asc' | 'desc';
};

/** The inverse of {@link parseRecordListQuery}: the query string that reproduces
 *  `query` (defaults omitted), used by the infinite-scroll fetch. */
export function recordListParams(query: RecordListQuery): URLSearchParams {
  const params = new URLSearchParams({ page: String(query.page) });
  if (query.includeDeleted) params.set('deleted', '1');
  if (query.sort === 'old') params.set('sort', 'old');
  if (query.sortBy !== 'createdAt') params.set('by', query.sortBy);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('size', String(query.pageSize));
  for (const id of query.typeIds) params.append('type', id);
  if (query.correspondent) params.set('correspondent', query.correspondent);
  if (query.search) params.set('q', query.search);
  if (query.period !== 'all') params.set('period', query.period);
  if (query.dateBasis !== 'date') params.set('basis', query.dateBasis);
  if (query.id) params.set('id', query.id);
  for (const id of query.projectIds) params.append('project', id);
  if (query.creatorId) params.set('creator', query.creatorId);
  if (query.assigneeId) params.set('assignee', query.assigneeId);
  if (query.scheduled) params.set('scheduled', '1');
  for (const col of TEXT_FILTER_COLUMNS) {
    const value = query.text[col];
    if (value) params.set(TEXT_PARAM_PREFIX + col, value);
  }
  for (const col of AMOUNT_COLUMNS) {
    const range = query.amounts[col];
    if (!range) continue;
    if (range.min !== null && range.min === range.max) {
      params.set(amountParam(col), String(range.min));
      continue;
    }
    if (range.min !== null) params.set(amountParam(col, 'min'), String(range.min));
    if (range.max !== null) params.set(amountParam(col, 'max'), String(range.max));
  }
  return params;
}

interface RecordRowWithType<TType> {
  type: TType;
  [key: string]: unknown;
}

/** Parse each row's type layout (raw JSON column) into a {@link Layout},
 *  falling back to `null` for a row whose layout fails to parse. */
export function projectRecordRows<
  T extends RecordRowWithType<TType>,
  TType extends { layout: unknown },
>(rows: T[]): Array<T & { type: Omit<TType, 'layout'> & { layout: Layout | null } }> {
  return rows.map((row) => {
    const parsed = layoutSchema.safeParse(row.type.layout);
    return {
      ...row,
      type: { ...row.type, layout: parsed.success ? parsed.data : null },
    };
  });
}
