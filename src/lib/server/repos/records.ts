import { ownerFallback, prisma } from '$lib/prisma';
import { Prisma } from '../../../../generated/prisma/client';
import { layoutSchema } from '$lib/schemas/types';
import type { ListQueryOptions, SortBy } from '$lib/records/listQuery';
import {
  hasAmountFilter,
  recordListWhere,
  searchWords,
  typeColumnContext,
} from '$lib/records/listWhere';
import { FIELD_TYPES } from '$lib/fields/registry';
import type { RecordOption } from '$lib/forms/recordOptions';
import { AMOUNT_COLUMNS, amountRelation, recordAccess, withAccess } from '$lib/server/db/amounts';
import { asForbidden, ForbiddenError } from '$lib/server/db/errors';
import { contextUserId } from '$lib/server/db/context';
import {
  mergeRecordChanges,
  RecordConflictError,
  recordVersion,
  sameFieldValue,
  type FieldConflict,
  type LastEditor,
  type RecordFields,
} from '$lib/recordMerge';
import { deleteBlobs, purgeableBlobKeys } from './fileBlobs';

const person = {
  select: { id: true, username: true, name: true, color: true, avatarSeed: true },
} as const;

// Shared include so list/detail return the same type + creator projection.
export const recordInclude = {
  type: {
    select: {
      id: true,
      code: true,
      color: true,
      iconSeed: true,
      layout: true,
      rendererId: true,
    },
  },
  creator: person,
  assignee: person,
  // The record's owner (LIT-25): only the owner can read an owned record, so only they see this.
  owner: person,
  // The linked record (self-relation) — just enough to label it in a relation chip.
  record: {
    select: { id: true, title: true, note: true },
  },
  // The universal project membership (many-to-many), for the project multiselect.
  projects: {
    select: { projectId: true, project: { select: { id: true, code: true, color: true } } },
  },
} as const;

/** Columns a record edit may write — the union of field-registry storage columns
 *  (see $lib/fields/registry). */
export interface UpdateRecordInput {
  creatorId?: string | null;
  assigneeId?: string | null;
  ownerId?: string | null;
  recordId?: string | null;
  projectIds?: string[];
  note?: string | null;
  footNote?: string | null;
  references?: string[];
  sum?: number | null;
  hours?: number | null;
  total?: number | null;
  date?: Date | string | null;
  start?: Date | string | null;
  end?: Date | string | null;
  /** Set by the schedule rules (LIT-28), never by a layout field. */
  allDay?: boolean | null;
  title?: string | null;
  description?: string | null;
  text?: string | null;
  unit?: string | null;
  from?: string | null;
  to?: string | null;
  fromGeo?: string | null;
  toGeo?: string | null;
}

// Derived from the field registry so a column a kind allows can never be
// silently dropped here. Relation foreign keys have dedicated handling.
const RELATION_COLUMNS = new Set<string>([
  ...FIELD_TYPES.user.columns,
  ...FIELD_TYPES.record.columns,
]);
const DATE_COLUMNS: readonly string[] = FIELD_TYPES.date.columns;

/** The scalar record columns a client-built input may write. Writes are built
 *  from the field registry's columns (never by spreading the input), so a crafted
 *  layout can't reach status, ids, timestamps or foreign keys through a free-form
 *  `writeTo`. */
const WRITABLE_COLUMNS: readonly string[] = [
  ...new Set(Object.values(FIELD_TYPES).flatMap((t) => t.columns)),
  'allDay',
].filter((c) => !RELATION_COLUMNS.has(c));

/** Thrown when a date column is given a string that doesn't parse as a date. */
export class InvalidDateError extends Error {
  constructor(
    readonly column: string,
    readonly value: unknown,
  ) {
    super(`Invalid date for "${column}": ${String(value)}`);
    this.name = 'InvalidDateError';
  }
}

function toDate(column: string, value: unknown): Date {
  const date = new Date(value as Date | string);
  if (Number.isNaN(date.getTime())) throw new InvalidDateError(column, value);
  return date;
}

function writableColumns(input: UpdateRecordInput) {
  const data: Record<string, unknown> = {};
  const source = input as Record<string, unknown>;
  for (const col of WRITABLE_COLUMNS) {
    const value = source[col];
    if (value === undefined) continue;
    // Date columns take a Date (null clears).
    data[col] = DATE_COLUMNS.includes(col) ? (value ? toDate(col, value) : null) : value;
  }
  return data;
}

export type CreateRecordInput = UpdateRecordInput & { typeId: string };

/** The list filters (see `RecordListFilters`; `correspondent` matches the column each
 *  record's type designates as recipient, `to` or `from`) plus paging and sort.
 *  `typeId` is shorthand for a one-element `typeIds`. */
export type ListRecordsOptions = ListQueryOptions & { typeId?: string };

const DEFAULT_PAGE_SIZE = 25;

// Ids of the records whose amounts, as the acting user reads them through the amounts
// door, pass every amount filter. Masked rows never match: no amount oracle.
async function amountMatchIds(amounts: ListRecordsOptions['amounts']): Promise<string[]> {
  const conds: Prisma.Sql[] = [];
  for (const col of AMOUNT_COLUMNS) {
    const range = amounts?.[col];
    if (!range) continue;
    const column = Prisma.raw(`a."${col}"`);
    if (range.min !== null) conds.push(Prisma.sql`${column} >= ${range.min}`);
    if (range.max !== null) conds.push(Prisma.sql`${column} <= ${range.max}`);
  }
  if (conds.length === 0) return [];
  const rows = await prisma.$queryRaw<{ recordId: string }[]>`
    SELECT a."recordId" FROM ${amountRelation()} a
    WHERE NOT a."masked" AND ${Prisma.join(conds, ' AND ')}`;
  return rows.map((r) => r.recordId);
}

// Build the WHERE the list, its JSON endpoint and the neighbour lookup share (via the
// pure `recordListWhere`), so a record's prev/next never drift from the list.
async function buildRecordWhere(options: ListRecordsOptions): Promise<Record<string, unknown>> {
  const filters = {
    ...options,
    typeIds: options.typeIds?.length ? options.typeIds : options.typeId ? [options.typeId] : [],
  };
  const needsTypes = Boolean(filters.correspondent?.trim() || searchWords(filters.search).length);
  const [types, amountIds] = await Promise.all([
    needsTypes ? prisma.type.findMany({ select: { id: true, layout: true } }) : Promise.resolve([]),
    hasAmountFilter(filters) ? amountMatchIds(filters.amounts) : Promise.resolve(null),
  ]);
  const parsed = types.map((t) => {
    const layout = layoutSchema.safeParse(t.layout);
    return { id: t.id, layout: layout.success ? layout.data : null };
  });
  return recordListWhere(filters, {
    now: new Date(),
    ...typeColumnContext(parsed),
    amountMatchIds: amountIds,
  });
}

type SortDir = 'asc' | 'desc';

/** The list order (LIT-22): by `createdAt`, or by the record's own `date` with undated
 *  records last; ties fall back to `createdAt` then `id`, so the order is total and
 *  {@link getRecordNeighbors} lines up with the list. `nulls` is only for reversing it. */
function recordOrderBy(
  sortBy: SortBy,
  dir: SortDir,
  nulls: 'first' | 'last' = 'last',
): Prisma.RecordOrderByWithRelationInput[] {
  const tail: Prisma.RecordOrderByWithRelationInput[] = [{ createdAt: dir }, { id: dir }];
  return sortBy === 'date' ? [{ date: { sort: dir, nulls } }, ...tail] : tail;
}

/** Keyset condition: the records strictly after `cur` in {@link recordOrderBy}'s order
 *  (`forward`), or strictly before it. Undated records sit after every dated one. */
function keysetBeyond(
  cur: { id: string; createdAt: Date; date: Date | null },
  sortBy: SortBy,
  dir: SortDir,
  forward: boolean,
): Record<string, unknown> {
  const op = (dir === 'desc') === forward ? 'lt' : 'gt';
  const tail = {
    OR: [
      { createdAt: { [op]: cur.createdAt } },
      { createdAt: cur.createdAt, id: { [op]: cur.id } },
    ],
  };
  if (sortBy !== 'date') return tail;
  const sameDate = { AND: [{ date: cur.date }, tail] };
  if (cur.date === null) return forward ? sameDate : { OR: [{ date: { not: null } }, sameDate] };
  return {
    OR: [{ date: { [op]: cur.date } }, ...(forward ? [{ date: null }] : []), sameDate],
  };
}

export async function listRecords(options: ListRecordsOptions = {}) {
  const page = options.page && options.page > 0 ? options.page : 1;
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;

  const where = await buildRecordWhere(options);
  const orderBy = recordOrderBy(options.sortBy ?? 'createdAt', options.sortDir ?? 'desc');

  const [rows, total] = await Promise.all([
    prisma.record.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: recordInclude,
    }),
    prisma.record.count({ where }),
  ]);
  return { rows: await withAccess(rows), total, page, pageSize };
}

/** How many records `options` matches (all pages), under the list's own WHERE. */
export async function countRecords(options: ListRecordsOptions = {}): Promise<number> {
  return prisma.record.count({ where: await buildRecordWhere(options) });
}

/** The distinct type ids of the records `options` matches. */
export async function listRecordTypeIds(options: ListRecordsOptions = {}): Promise<string[]> {
  const rows = await prisma.record.findMany({
    where: await buildRecordWhere(options),
    distinct: ['typeId'],
    select: { typeId: true },
  });
  return rows.map((r) => r.typeId);
}

/** The ids of the first `cap` records `options` matches, in list order, and how many match in
 *  all (LIT-26 "select all N matching"). Read through the scoped client: RLS and the owner
 *  rule decide which records exist for the acting user, exactly as in the list. */
export async function listRecordIds(
  options: ListRecordsOptions,
  cap: number,
): Promise<{ ids: string[]; total: number }> {
  const where = await buildRecordWhere(options);
  const orderBy = recordOrderBy(options.sortBy ?? 'createdAt', options.sortDir ?? 'desc');
  const [rows, total] = await Promise.all([
    prisma.record.findMany({ where, orderBy, take: cap, select: { id: true } }),
    prisma.record.count({ where }),
  ]);
  return { ids: rows.map((r) => r.id), total };
}

/** Every record `options` matches, in list order, read in keyset pages of `batchSize`
 *  through the scoped client (RLS and the owner rule apply as in the list), amounts
 *  merged through the amounts door. Yields one page at a time: nothing holds the whole
 *  set (LIT-27 export; LIT-17 can reuse it). `page`/`pageSize` in `options` are ignored. */
export async function* streamRecords(options: ListRecordsOptions = {}, batchSize = 500) {
  const where = await buildRecordWhere(options);
  const sortBy = options.sortBy ?? 'createdAt';
  const dir = options.sortDir ?? 'desc';
  const orderBy = recordOrderBy(sortBy, dir);
  const page = (after: { id: string; createdAt: Date; date: Date | null } | null) =>
    prisma.record.findMany({
      where: after ? { AND: [where, keysetBeyond(after, sortBy, dir, true)] } : where,
      orderBy,
      take: batchSize,
      include: recordInclude,
    });
  let last: { id: string; createdAt: Date; date: Date | null } | null = null;
  for (;;) {
    const rows = await page(last);
    if (rows.length === 0) return;
    yield await withAccess(rows);
    if (rows.length < batchSize) return;
    last = rows[rows.length - 1];
  }
}

/** Count and amount totals of the whole filtered list (LIT-22). */
export type RecordListTotals = {
  /** Every record the list's WHERE matches (all pages). */
  count: number;
  sum: number;
  hours: number;
  total: number;
  /** Matched records whose amounts the acting user may not see: left out of the sums. */
  masked: number;
  /** True when `masked > 0`: the sums cover only part of the list. */
  partial: boolean;
};

/** Count and sum/hours/total for every record `options` matches, over all pages. The set
 *  is the list's own WHERE ({@link buildRecordWhere}, so RLS and owned records apply as
 *  in the list); the sums are computed in SQL through the amounts door, never the raw
 *  columns: masked rows add nothing and make the totals `partial`. */
export async function listRecordTotals(
  options: ListRecordsOptions = {},
): Promise<RecordListTotals> {
  const where = await buildRecordWhere(options);
  const ids = (await prisma.record.findMany({ where, select: { id: true } })).map((r) => r.id);
  if (ids.length === 0) return { count: 0, sum: 0, hours: 0, total: 0, masked: 0, partial: false };
  const [row] = await prisma.$queryRaw<
    {
      sum: Prisma.Decimal | null;
      hours: number | null;
      total: Prisma.Decimal | null;
      masked: bigint;
    }[]
  >`SELECT SUM(a."sum") FILTER (WHERE NOT a."masked") AS "sum",
           SUM(a."hours") FILTER (WHERE NOT a."masked") AS "hours",
           SUM(a."total") FILTER (WHERE NOT a."masked") AS "total",
           COUNT(*) FILTER (WHERE a."masked") AS "masked"
    FROM ${amountRelation()} a WHERE a."recordId" = ANY(${ids}::text[])`;
  const masked = Number(row?.masked ?? 0);
  return {
    count: ids.length,
    sum: Number(row?.sum ?? 0),
    hours: Number(row?.hours ?? 0),
    total: Number(row?.total ?? 0),
    masked,
    partial: masked > 0,
  };
}

/** One entry of the reminders strip: the earliest pending reminder of an assignee. */
export interface ReminderEntry {
  /** The assignee's user id; `null` is the "All" entry (every assignee, assigned or not). */
  assigneeId: string | null;
  /** The earliest `start` among that assignee's pending reminders. */
  start: Date;
  /** How many pending reminders the entry stands for. */
  count: number;
}

/** The reminders strip (LIT-28): for each assignee the earliest pending reminder (a record
 *  with `start` set, ACTIVE, of a non-system type), plus an "All" entry first
 *  (`assigneeId: null`). One SQL query under the session's RLS, so records the acting user
 *  cannot read (including owned ones) never count. Entries are ordered earliest first, so
 *  overdue ones lead. */
export async function listReminders(): Promise<ReminderEntry[]> {
  const rows = await prisma.$queryRaw<
    { assigneeId: string | null; start: Date; count: bigint; grouping: number }[]
  >`SELECT r."assigneeId", MIN(r."start") AS "start", COUNT(*) AS "count",
           GROUPING(r."assigneeId") AS "grouping"
    FROM "lit_record" r JOIN "lit_type" t ON t."id" = r."typeId"
    WHERE r."status" = 'ACTIVE' AND r."start" IS NOT NULL AND NOT t."system"
    GROUP BY GROUPING SETS ((r."assigneeId"), ())
    ORDER BY "grouping" DESC, MIN(r."start") ASC, r."assigneeId" COLLATE "C" ASC`;
  // Unassigned reminders only count towards "All" (no assignee entry); no reminders at all
  // still yields the empty grand-total row, which is dropped.
  return rows
    .filter((r) => r.start !== null && (r.grouping === 1 || r.assigneeId !== null))
    .map((r) => ({
      assigneeId: r.grouping === 1 ? null : r.assigneeId,
      start: r.start,
      count: Number(r.count),
    }));
}

/** The records just before and after `id` in the list `options` describes (same
 *  WHERE and order as {@link listRecords}); `null` at either end, or both when the
 *  record is not readable. */
export async function getRecordNeighbors(
  id: string,
  options: ListRecordsOptions = {},
): Promise<{ prevId: string | null; nextId: string | null }> {
  const current = await prisma.record.findUnique({
    where: { id },
    select: { id: true, createdAt: true, date: true },
  });
  if (!current) return { prevId: null, nextId: null };
  const where = await buildRecordWhere(options);
  const sortBy = options.sortBy ?? 'createdAt';
  const dir = options.sortDir ?? 'desc';
  const back = dir === 'desc' ? 'asc' : 'desc';
  const [next, prev] = await Promise.all([
    prisma.record.findFirst({
      where: { AND: [where, keysetBeyond(current, sortBy, dir, true)] },
      orderBy: recordOrderBy(sortBy, dir),
      select: { id: true },
    }),
    // The list's order reversed exactly, so undated rows come first going back.
    prisma.record.findFirst({
      where: { AND: [where, keysetBeyond(current, sortBy, dir, false)] },
      orderBy: recordOrderBy(sortBy, back, 'first'),
      select: { id: true },
    }),
  ]);
  return { prevId: prev?.id ?? null, nextId: next?.id ?? null };
}

const OPTION_LABEL_MAX = 120;

type OptionLabelRow = {
  id: string;
  title: string | null;
  note: string | null;
  date: Date | null;
  createdAt: Date;
  type: { code: string };
};

const OPTION_SELECT = {
  id: true,
  title: true,
  note: true,
  date: true,
  createdAt: true,
  type: { select: { code: true } },
} as const;

/** Picker label: the title, else the note, else "<type code> · <YYYY-MM-DD>"
 *  (the record's date, else its creation date) so untitled records stay
 *  recognisable and findable by type code. */
function recordOptionLabel(r: OptionLabelRow): string {
  const label =
    r.title ?? r.note ?? `${r.type.code} · ${(r.date ?? r.createdAt).toISOString().slice(0, 10)}`;
  return label.length > OPTION_LABEL_MAX ? `${label.slice(0, OPTION_LABEL_MAX)}…` : label;
}

const TEXT_SEARCH_MIN = 3;

/** Active records matching `q` (title, note, type code, and — for queries of at
 *  least `TEXT_SEARCH_MIN` characters — text; case-insensitive)
 *  for a `record` relation picker — id + a short label (see `recordOptionLabel`).
 *  Optionally excludes one id so a record can't link to itself. Newest first,
 *  capped at `limit`. */
export async function searchRecordOptions(
  options: { q?: string; limit?: number; excludeId?: string } = {},
): Promise<RecordOption[]> {
  const q = options.q?.trim();
  const rows = await prisma.record.findMany({
    where: {
      status: 'ACTIVE',
      ...(options.excludeId ? { id: { not: options.excludeId } } : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: 'insensitive' } },
              { note: { contains: q, mode: 'insensitive' } },
              // `text` is unindexed and can be book-length: only scan it once
              // the query is specific enough to be worth it.
              ...(q.length >= TEXT_SEARCH_MIN
                ? [{ text: { contains: q, mode: 'insensitive' as const } }]
                : []),
              { type: { code: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: options.limit ?? 20,
    select: OPTION_SELECT,
  });
  return rows.map((r) => ({ id: r.id, label: recordOptionLabel(r) }));
}

/** The records with exactly these ids (any status), so a form can label the
 *  values it already holds without shipping the whole record list. */
export async function resolveRecordOptions(ids: string[]): Promise<RecordOption[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.record.findMany({
    where: { id: { in: ids } },
    select: OPTION_SELECT,
  });
  return rows.map((r) => ({ id: r.id, label: recordOptionLabel(r) }));
}

export async function getRecordById(id: string) {
  const row = await prisma.record.findUnique({ where: { id }, include: recordInclude });
  return row ? (await withAccess([row]))[0] : null;
}

export interface CorrespondenceThread {
  prevId: string | null;
  nextId: string | null;
  /** 1-based position of the current letter in the thread (0 if not found). */
  position: number;
  /** Total letters in the thread. */
  total: number;
}

// The characters JS `String.prototype.trim()` strips, for Postgres' btrim().
const TRIM_CHARS =
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

/**
 * The correspondence a letter belongs to: every record of the same type whose
 * {from, to} matches this letter's two endpoints in either direction (the stack
 * of letters between the same two people), ordered by entry time. Returns the
 * previous/next letter ids plus this letter's position and the thread size.
 *
 * Endpoints are matched trimmed + case-insensitively, entirely in the database
 * (`lower(btrim(...))` on both sides), so there is a single definition of
 * equality — no JS/Postgres case-folding disagreement (e.g. "İ", "ß") that a
 * prefilter-then-recheck could turn into a missed match.
 */
export async function getCorrespondenceNeighbors(options: {
  id: string;
  from: string;
  to: string;
  typeId: string;
  includeDeleted?: boolean;
}): Promise<CorrespondenceThread> {
  if (!options.from.trim() || !options.to.trim()) {
    return { prevId: null, nextId: null, position: 0, total: 0 };
  }

  const statusFilter = options.includeDeleted ? Prisma.empty : Prisma.sql`AND "status" = 'ACTIVE'`;
  // Both the columns and the bound endpoints are normalised by the same SQL
  // expression, trimming the same set as JS `String.trim()` (NBSP and other
  // Unicode spaces included) so a record always matches its own thread.
  const norm = (value: Prisma.Sql) => Prisma.sql`lower(btrim(${value}, ${TRIM_CHARS}))`;
  const from = norm(Prisma.raw('"from"'));
  const to = norm(Prisma.raw('"to"'));
  const a = norm(Prisma.sql`${options.from}`);
  const b = norm(Prisma.sql`${options.to}`);
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "lit_record"
    WHERE "typeId" = ${options.typeId} ${statusFilter}
      AND (
        (${from} = ${a} AND ${to} = ${b})
        OR (${from} = ${b} AND ${to} = ${a})
      )
    ORDER BY "createdAt" ASC, "id" ASC`;

  const i = rows.findIndex((r) => r.id === options.id);
  if (i === -1) return { prevId: null, nextId: null, position: 0, total: rows.length };
  return {
    prevId: rows[i - 1]?.id ?? null,
    nextId: rows[i + 1]?.id ?? null,
    position: i + 1,
    total: rows.length,
  };
}

/** A letter reduced to what the correspondence map needs: its id, endpoints
 *  (names + geo strings) and subject. Geo is left as the raw "lat,lng" string so
 *  the renderer parses it with the same {@link parseLatLng} the live form uses. */
export interface CorrespondenceMapLetter {
  id: string;
  from: string | null;
  to: string | null;
  fromGeo: string | null;
  toGeo: string | null;
  title: string | null;
}

/**
 * Every letter of a type that can be plotted — i.e. has at least one geo
 * endpoint — for the detail view's correspondence map. A lean projection (ids,
 * endpoints, geo, subject) ordered deterministically by entry time, so the
 * current letter can be drawn highlighted among the rest of the correspondence.
 */
export async function listCorrespondenceMap(options: {
  typeId: string;
  includeDeleted?: boolean;
}): Promise<CorrespondenceMapLetter[]> {
  const filters: Record<string, unknown>[] = [
    { typeId: options.typeId },
    { OR: [{ fromGeo: { not: null } }, { toGeo: { not: null } }] },
  ];
  if (!options.includeDeleted) filters.push({ status: 'ACTIVE' });

  return prisma.record.findMany({
    where: { AND: filters },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, from: true, to: true, fromGeo: true, toGeo: true, title: true },
  });
}

// A project membership for a nested join write: connect the project, create the
// join row.
function projectLinks(projectIds: string[]) {
  return [...new Set(projectIds)].map((id) => ({ project: { connect: { id } } }));
}

/** Per-field relation problems from {@link validateRecordRelations}: either the
 *  referenced row doesn't exist (or is inactive), or — for `recordId` only — it
 *  points at the record itself. */
export type RecordRelationErrors = Partial<
  Record<'creatorId' | 'assigneeId' | 'ownerId' | 'recordId' | 'projectIds', 'notFound' | 'self'>
>;

/**
 * Check that every relation id a record form submits (creator/assignee users,
 * linked record, projects) actually resolves to an active row, before the write reaches
 * Prisma — an unchecked id otherwise 500s at the `connect`. One query per
 * related model. `currentId` (update only) also rejects a record linking to
 * itself.
 */
export async function validateRecordRelations(
  input: {
    creatorId?: string | null;
    assigneeId?: string | null;
    ownerId?: string | null;
    recordId?: string | null;
    projectIds?: string[] | null;
  },
  options: { currentId?: string } = {},
): Promise<RecordRelationErrors | null> {
  const errors: RecordRelationErrors = {};

  const userIds = [input.creatorId, input.assigneeId, input.ownerId].filter(
    (v): v is string => !!v,
  );
  if (userIds.length) {
    const found = await prisma.user.findMany({
      where: { id: { in: userIds }, status: 'ACTIVE' },
      select: { id: true },
    });
    const foundIds = new Set(found.map((u) => u.id));
    if (input.creatorId && !foundIds.has(input.creatorId)) errors.creatorId = 'notFound';
    if (input.assigneeId && !foundIds.has(input.assigneeId)) errors.assigneeId = 'notFound';
    if (input.ownerId && !foundIds.has(input.ownerId)) errors.ownerId = 'notFound';
  }

  if (input.recordId) {
    if (options.currentId && input.recordId === options.currentId) {
      errors.recordId = 'self';
    } else {
      const found = await prisma.record.findFirst({
        where: { id: input.recordId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!found) errors.recordId = 'notFound';
    }
  }

  const projectIds = [...new Set(input.projectIds ?? [])];
  if (projectIds.length) {
    const count = await prisma.project.count({
      where: { id: { in: projectIds }, status: 'ACTIVE' },
    });
    if (count !== projectIds.length) errors.projectIds = 'notFound';
  }

  return Object.keys(errors).length ? errors : null;
}

/**
 * The new owner when `ownerId` names someone other than the acting user (LIT-25 hand-off), else
 * null. Such a write cannot be a plain INSERT/UPDATE: the new row would be invisible to its
 * writer, so the database refuses it; it goes through `lit_record_hand_off` instead.
 */
function handOffTarget(ownerId: string | null | undefined): string | null {
  const me = contextUserId();
  return typeof me === 'string' && ownerId && ownerId !== me ? ownerId : null;
}

const handOff = (id: string, to: string | null) =>
  prisma.$executeRaw`SELECT lit_record_hand_off(${id}, ${to})`;

export async function createRecord(input: CreateRecordInput) {
  const { typeId, creatorId, assigneeId, ownerId, recordId, projectIds } = input;
  const handTo = handOffTarget(ownerId);
  // `type: { connect }` forces Prisma's checked create input, so every relation
  // FK must use the connect form (scalar `assigneeId`/`recordId` are rejected there).
  const data = {
    type: { connect: { id: typeId } },
    ...(creatorId ? { creator: { connect: { id: creatorId } } } : {}),
    ...(assigneeId ? { assignee: { connect: { id: assigneeId } } } : {}),
    ...(ownerId && !handTo ? { owner: { connect: { id: ownerId } } } : {}),
    ...(recordId ? { record: { connect: { id: recordId } } } : {}),
    ...(projectIds?.length ? { projects: { create: projectLinks(projectIds) } } : {}),
    ...writableColumns(input),
  };
  let created;
  try {
    if (handTo) {
      // Created without owner (the writer sees it), then handed off. Two statements, not one
      // transaction: on the scoped client each array-transaction member runs in its own
      // transaction, so the hand-off could not see the new row. A failure between the two
      // leaves an unowned record, which is the fail-safe side (the creator still has it).
      const id = crypto.randomUUID();
      created = await prisma.record.create({ data: { ...data, id } });
      await handOff(id, handTo);
    } else {
      created = await prisma.record.create({ data });
    }
  } catch (e) {
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
  const [row] = await withAccess([created]);
  return handTo ? { ...row, handedOff: true as const } : row;
}

/**
 * Edit a record the acting user may write. Throws {@link ForbiddenError} when the record
 * is not visible or not writable for them (the database says so too; checking first gives
 * a clean answer instead of a bare "not found"). When the amounts are masked for them
 * (sum, hours, total read as NULL) they are dropped from the input: writing the masked
 * NULL back would be refused, and an editor must not overwrite what they cannot see.
 */
export interface UpdateRecordOptions {
  /** The {@link recordVersion} the editor loaded. When given, a stale write never overwrites
   *  silently: non-clashing changes merge, clashing ones throw {@link RecordConflictError}. */
  expectedVersion?: string;
  /** The record's field values as the editor loaded them. Needed to merge changes to different
   *  fields; without it every field that differs from the current value counts as a conflict. */
  base?: RecordFields;
}

/** Row values as plain data: Decimals become numbers so they compare with what an editor sends. */
function plainRow(row: Record<string, unknown>): RecordFields {
  const out: RecordFields = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Prisma.Decimal ? v.toNumber() : v;
  return out;
}

async function lastEditorOf(id: string): Promise<LastEditor | null> {
  try {
    const rows = await prisma.$queryRaw<{ actorId: string | null; createdAt: Date }[]>`
      SELECT "actorId", "createdAt" FROM lit_record_history(${id}, NULL::bigint, 1::int)`;
    return rows[0] ? { userId: rows[0].actorId, at: rows[0].createdAt } : null;
  } catch {
    return null; // history not readable for this user: the editor stays unknown
  }
}

export async function updateRecord(
  id: string,
  input: UpdateRecordInput,
  options: UpdateRecordOptions = {},
) {
  return writeRecord(id, input, options);
}

/** Soft delete (LIT-23): set the record INACTIVE. Goes through the same write path as an edit,
 *  so it needs WRITE, is version-guarded when `expectedVersion` is given, and its history row is
 *  an UPDATE whose `changed` contains `status`. Readers keep seeing it; the gateway does not. */
export async function deactivateRecord(id: string, options: { expectedVersion?: string } = {}) {
  return writeRecord(id, {}, options, 'INACTIVE');
}

/** Undo {@link deactivateRecord}: set the record ACTIVE again (same checks). */
export async function restoreRecord(id: string, options: { expectedVersion?: string } = {}) {
  return writeRecord(id, {}, options, 'ACTIVE');
}

/** Thrown by {@link purgeRecord} for a record that is still ACTIVE: deactivate it first. */
export class RecordNotInactiveError extends Error {
  constructor(readonly id: string) {
    super(`Record ${id} is active: deactivate it before purging`);
    this.name = 'RecordNotInactiveError';
  }
}

/** Hard-delete an INACTIVE record; its project links and mentions cascade. Whoever may write the
 *  record may purge it (the delete policy is the write set); anyone else gets
 *  {@link ForbiddenError}. An ACTIVE record is refused with {@link RecordNotInactiveError}, also
 *  when it is restored between the check and the delete. Its file records (LIT-31) go with it
 *  (database trigger), and so do their blobs, once the delete has succeeded. */
export async function purgeRecord(id: string): Promise<void> {
  const row = await prisma.record.findUnique({ where: { id }, select: { status: true } });
  if (row?.status === 'ACTIVE') throw new RecordNotInactiveError(id);
  const blobKeys = await purgeableBlobKeys(id);
  try {
    await prisma.record.delete({ where: { id, status: 'INACTIVE' } });
  } catch (e) {
    if (row && e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
      const now = await prisma.record.findUnique({ where: { id }, select: { status: true } });
      if (now?.status === 'ACTIVE') throw new RecordNotInactiveError(id);
    }
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
  await deleteBlobs(blobKeys);
}

async function writeRecord(
  id: string,
  input: UpdateRecordInput,
  options: UpdateRecordOptions,
  status?: 'ACTIVE' | 'INACTIVE',
) {
  const access = (await recordAccess([id])).get(id);
  if (!access?.canWrite) {
    // A record the editor can no longer see is gone as far as they can tell: report that as a
    // conflict (deleted) rather than a permission error, so their typed input can be kept.
    if (
      options.expectedVersion !== undefined &&
      !(await prisma.record.findUnique({ where: { id }, select: { id: true } }))
    ) {
      throw new RecordConflictError({ current: null });
    }
    throw new ForbiddenError();
  }
  const rest: UpdateRecordInput = { ...input };
  if (access.amountsMasked) for (const col of AMOUNT_COLUMNS) delete rest[col];

  const { projectIds, creatorId, assigneeId, ownerId, recordId } = rest;
  const handTo = handOffTarget(ownerId);
  const scalars: RecordFields = {
    // Relation FKs are written as scalars on update (null clears the link).
    ...(creatorId !== undefined ? { creatorId } : {}),
    ...(assigneeId !== undefined ? { assigneeId } : {}),
    // A hand-off to someone else is a separate statement (see handOffTarget).
    ...(ownerId !== undefined && !handTo ? { ownerId } : {}),
    ...(recordId !== undefined ? { recordId } : {}),
    ...writableColumns(rest),
    // Status is never client input (not a registry column); only deactivate/restore set it.
    ...(status ? { status } : {}),
  };
  let updated;
  try {
    if (options.expectedVersion === undefined) {
      const row = await prisma.record.findUnique({ where: { id }, include: linkedProjects });
      const data = { ...scalars, ...(await nestedWrites(row, scalars, projectIds)) };
      updated = await prisma.record.update({ where: { id }, data });
      if (handTo) await handOff(id, handTo);
    } else {
      updated = await updateGuarded(id, scalars, projectIds, options, handTo);
    }
  } catch (e) {
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
  // After a hand-off the writer cannot read the record any more: it comes back masked, flagged.
  const [row] = await withAccess([updated]);
  return handTo ? { ...row, handedOff: true as const } : row;
}

const linkedProjects = { projects: { select: { projectId: true } } } as const;

type RowWithLinks = { text: string | null; projects: { projectId: string }[] };

/**
 * The relation writes that ride along with a record update, diffed against `row` (the record
 * as read just before the write):
 * - A provided project list sets the membership, by difference: only links that are added or
 *   removed are written. Linking and unlinking need write on the project too (see the link
 *   policies), so a writer who leaves the project list as it is must not touch it.
 * - Mentions are character offsets into `text`: once the text changes they would point at the
 *   wrong words, so a text edit drops them (the delete needs write on the record).
 */
async function nestedWrites(
  row: RowWithLinks | null,
  scalars: RecordFields,
  projectIds: string[] | undefined,
) {
  let projects: object | undefined;
  if (projectIds !== undefined) {
    const want = new Set(projectIds);
    const have = new Set((row?.projects ?? []).map((l) => l.projectId));
    const add = [...want].filter((p) => !have.has(p));
    const drop = [...have].filter((p) => !want.has(p));
    if (add.length + drop.length && !ownerFallback()) {
      // The database would silently skip a link it may not delete; say so instead.
      const ok = new Set(
        (await prisma.$queryRaw<{ id: string }[]>`SELECT lit_project_ids('link') AS id`).map(
          (r) => r.id,
        ),
      );
      if ([...add, ...drop].some((p) => !ok.has(p))) throw new ForbiddenError();
    }
    if (add.length + drop.length) {
      projects = {
        ...(drop.length ? { deleteMany: { projectId: { in: drop } } } : {}),
        ...(add.length ? { create: projectLinks(add) } : {}),
      };
    }
  }
  const textChanged = scalars.text !== undefined && (row?.text ?? null) !== (scalars.text ?? null);
  return {
    ...(projects ? { projects } : {}),
    ...(textChanged ? { mentions: { deleteMany: {} } } : {}),
  };
}

/**
 * The record as the merge sees it: plain column values plus its project ids (sorted). The app's
 * role cannot read the amount columns on the table, so they come from the access view; when
 * they are masked the editor's amount changes were already dropped, so they never compare.
 */
async function mergeView(
  row: Record<string, unknown> & RowWithLinks & { id: string },
): Promise<RecordFields> {
  const { projects, ...columns } = row;
  const access = (await recordAccess([row.id])).get(row.id);
  const amounts =
    access && !access.amountsMasked
      ? { sum: access.sum, hours: access.hours, total: access.total }
      : {};
  return {
    ...plainRow(columns),
    ...amounts,
    projectIds: projects.map((l) => l.projectId).sort(),
  };
}

/**
 * Write only if the record is still at `expectedVersion`: ONE `update` filtered on `updatedAt`
 * that carries the columns and the project/mention writes together, so they land atomically
 * and a project-only change is version-checked like any field (it moves `updatedAt` too).
 * A stale version is merged field by field (project ids as a set) when `base` is known; a
 * lost race is retried once against the fresh row. Otherwise throws {@link RecordConflictError}.
 */
async function updateGuarded(
  id: string,
  scalars: RecordFields,
  projectIds: string[] | undefined,
  options: UpdateRecordOptions,
  handTo: string | null = null,
) {
  const incoming: RecordFields = {
    ...scalars,
    ...(projectIds !== undefined ? { projectIds } : {}),
  };
  let version = options.expectedVersion as string;
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await prisma.record.findUnique({ where: { id }, include: linkedProjects });
    if (!row) throw new RecordConflictError({ current: null });
    let write = incoming;
    if (recordVersion(row.updatedAt) !== version) {
      const current = await mergeView(row);
      let conflicts: FieldConflict[];
      if (options.base) {
        const result = mergeRecordChanges(options.base, current, incoming);
        if (result.kind === 'deleted') throw new RecordConflictError({ current: null });
        write = result.merged;
        conflicts = result.kind === 'conflict' ? result.conflicts : [];
      } else {
        conflicts = Object.keys(incoming)
          .filter((f) => incoming[f] !== undefined && !sameFieldValue(f, incoming[f], current[f]))
          .map((f) => ({ field: f, base: undefined, current: current[f], incoming: incoming[f] }));
        write = {};
      }
      if (conflicts.length) {
        throw new RecordConflictError({ current, conflicts, lastEditor: await lastEditorOf(id) });
      }
      version = recordVersion(row.updatedAt);
    }
    const { projectIds: wantProjects, ...columns } = write;
    const nested = await nestedWrites(
      row,
      columns,
      Array.isArray(wantProjects) ? wantProjects.map(String) : undefined,
    );
    if (!Object.keys(columns).length && !Object.keys(nested).length) {
      if (handTo) await handOff(id, handTo);
      return row; // nothing else to write
    }
    try {
      const update = prisma.record.update({
        where: { id, updatedAt: new Date(version) },
        // `updatedAt` is set by hand: Prisma leaves it alone when only relations change.
        data: { ...columns, ...nested, updatedAt: new Date() },
      });
      if (!handTo) return await update;
      const written = await update;
      await handOff(id, handTo);
      return written;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')) throw e;
      // Not found: either someone wrote since our read (look again, once) or the failure is
      // the write's own (e.g. a link to a missing project), which must surface as it is.
      const now = await prisma.record.findUnique({ where: { id }, select: { updatedAt: true } });
      if (now && recordVersion(now.updatedAt) === version) throw e;
    }
  }
  const row = await prisma.record.findUnique({ where: { id }, include: linkedProjects });
  throw new RecordConflictError({
    current: row ? await mergeView(row) : null,
    lastEditor: row ? await lastEditorOf(id) : null,
  });
}
