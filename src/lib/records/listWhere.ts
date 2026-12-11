import { recipientColumn, type Layout } from '$lib/schemas/types';
import { AMOUNT_COLUMNS } from '$lib/fields/amounts';
import { TEXT_FILTER_COLUMNS, type RecordListFilters } from './listQuery';
import { periodRange } from './period';

/** Most search words honoured; the rest are ignored. */
export const MAX_SEARCH_WORDS = 10;

/** Field kinds whose column holds searchable text. */
const SEARCHABLE_KINDS = new Set(['text', 'markdown']);

/** What the WHERE builder needs from the database, gathered by the repo once per
 *  query so the builder itself stays pure. */
export interface RecordWhereContext {
  now: Date;
  /** Type ids grouped by the column their layout designates as the recipient. */
  recipientTypes: { to: string[]; from: string[] };
  /** For each text column, the ids of the types whose layout has a text or
   *  markdown field writing to it: search looks only where a type writes. */
  searchTypesByColumn: Record<string, string[]>;
  /** Ids of the records whose amounts, as the acting user reads them through the
   *  amounts door (`lit_record_amount`), pass the amount filters; `null` when no
   *  amount filter is set. */
  amountMatchIds: string[] | null;
}

/** The layout-derived parts of {@link RecordWhereContext}, from each type's layout. */
export function typeColumnContext(
  types: { id: string; layout: Layout | null }[],
): Pick<RecordWhereContext, 'recipientTypes' | 'searchTypesByColumn'> {
  const recipientTypes = { to: [] as string[], from: [] as string[] };
  const searchTypesByColumn: Record<string, string[]> = {};
  for (const t of types) {
    const col = recipientColumn(t.layout);
    if (col) recipientTypes[col].push(t.id);
    for (const field of t.layout?.fields ?? []) {
      if (!SEARCHABLE_KINDS.has(field.kind)) continue;
      (searchTypesByColumn[field.writeTo] ??= []).push(t.id);
    }
  }
  return { recipientTypes, searchTypesByColumn };
}

/** The search words: whitespace-separated, de-duplicated case-insensitively, capped. */
export function searchWords(search: string | null | undefined): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const word of search?.trim().split(/\s+/) ?? []) {
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words.slice(0, MAX_SEARCH_WORDS);
}

/** True when any amount filter (sum, hours, total) is set. */
export function hasAmountFilter(filters: Partial<RecordListFilters>): boolean {
  return AMOUNT_COLUMNS.some((col) => filters.amounts?.[col] !== undefined);
}

const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });

/** A clause no record satisfies (record ids are never empty). */
const NOTHING = { id: '' };

function searchWordClause(word: string, ctx: RecordWhereContext): Record<string, unknown> {
  const match = contains(word);
  const person = { OR: [{ username: match }, { name: match }] };
  const or: Record<string, unknown>[] = [];
  for (const [col, typeIds] of Object.entries(ctx.searchTypesByColumn)) {
    if (typeIds.length) or.push({ typeId: { in: typeIds }, [col]: match });
  }
  or.push(
    { type: { code: match } },
    { projects: { some: { project: { code: match } } } },
    { creator: person },
    { assignee: person },
  );
  return { OR: or };
}

/**
 * The one WHERE every view of the record list shares: the list page, the
 * `/data/records` endpoint, the prev/next neighbours and (LIT-22) the totals, so
 * they can never drift apart. Visibility (RLS, hidden records) is the database's
 * job and is not repeated here.
 */
export function recordListWhere(
  filters: Partial<RecordListFilters>,
  ctx: RecordWhereContext,
): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  if (!filters.includeDeleted) and.push({ status: 'ACTIVE' });
  // No type chosen: the default list leaves out system types (saved filters, LIT-21), which
  // are not business records. Choosing such a type explicitly still lists its records.
  if (filters.typeIds?.length) and.push({ typeId: { in: filters.typeIds } });
  else and.push({ type: { system: false } });
  if (filters.id) and.push({ id: filters.id });
  if (filters.projectIds?.length) {
    and.push({ projects: { some: { projectId: { in: filters.projectIds } } } });
  }
  if (filters.creatorId) and.push({ creatorId: filters.creatorId });
  if (filters.assigneeId) and.push({ assigneeId: filters.assigneeId });
  if (filters.scheduled) and.push({ start: { not: null } });

  const correspondent = filters.correspondent?.trim();
  if (correspondent) {
    const match = contains(correspondent);
    const { to, from } = ctx.recipientTypes;
    const or: Record<string, unknown>[] = [];
    if (to.length) or.push({ typeId: { in: to }, to: match });
    if (from.length) or.push({ typeId: { in: from }, from: match });
    // No recipient-bearing types → match nothing rather than everything.
    and.push(or.length ? { OR: or } : NOTHING);
  }

  for (const word of searchWords(filters.search)) and.push(searchWordClause(word, ctx));

  const range = filters.period ? periodRange(filters.period, ctx.now) : null;
  if (range) and.push({ [filters.dateBasis ?? 'date']: range });

  // Only known text columns: a crafted key never reaches another column.
  for (const col of TEXT_FILTER_COLUMNS) {
    const value = filters.text?.[col];
    if (value) and.push({ [col]: contains(value) });
  }

  // Amounts are never filtered on the raw columns: the repo resolves them through
  // the amounts door, so a masked amount can never match (no amount oracle).
  if (hasAmountFilter(filters)) {
    and.push(ctx.amountMatchIds?.length ? { id: { in: ctx.amountMatchIds } } : NOTHING);
  }

  return and.length ? { AND: and } : {};
}
