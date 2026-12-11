/**
 * Pure itcrm -> lit-crm value mapping (LIT-35 step 19): the generated itcrm layout every
 * imported type gets, a Data row's record columns, a template snapshot (Data Status 10) and a
 * saved filter's `/data` query. No database access; `importEntities.ts` writes the results.
 */
import { parseItcrmDate } from './dates';
import { parseIdList, round2 } from './plan';
import type { ItcrmData, ItcrmFilter } from './source';

/** A layout field as `src/lib/schemas/types.ts` validates it. */
export interface LayoutField {
  id: string;
  label: string;
  kind: 'text' | 'number' | 'datetime' | 'user';
  writeTo: string;
}

export interface ItcrmLayout {
  fields: LayoutField[];
  projects: 'required';
}

const field = (label: string, kind: LayoutField['kind'], writeTo: string): LayoutField => ({
  id: `itcrm-${label.toLowerCase()}`,
  label,
  kind,
  writeTo,
});

/**
 * The layout every imported type starts with: each itcrm Data column under its itcrm name,
 * written to the column the owner decisions fixed (TextOrder -> title, TextType -> description,
 * PlaceTaken -> from, PlaceDone -> to, Note -> note, BookNote -> text, PriceNote -> footNote,
 * IDDoc -> unit), the amounts, Date, the person (IDPerson -> ownerId), the reminder range
 * (RemindTo -> assignee, RemindDate/RemindDateEnd -> start/end) and a required project.
 */
export const ITCRM_LAYOUT: ItcrmLayout = {
  fields: [
    field('TextOrder', 'text', 'title'),
    field('TextType', 'text', 'description'),
    field('IDDoc', 'text', 'unit'),
    field('Date', 'datetime', 'date'),
    field('PlaceTaken', 'text', 'from'),
    field('PlaceDone', 'text', 'to'),
    field('Sum', 'number', 'sum'),
    field('Hours', 'number', 'hours'),
    field('TotalPrice', 'number', 'total'),
    field('PriceNote', 'text', 'footNote'),
    field('Note', 'text', 'note'),
    field('BookNote', 'text', 'text'),
    field('IDPerson', 'user', 'ownerId'),
    field('RemindTo', 'user', 'assigneeId'),
    field('RemindDate', 'datetime', 'start'),
    field('RemindDateEnd', 'datetime', 'end'),
  ],
  projects: 'required',
};

/** The default colour of a new type (`DEFAULT_TYPE_COLOR`); itcrm types have none. */
export const IMPORTED_TYPE_COLOR = '#3b82f6';
export const DEFAULT_COLOR = '#000000';

const HEX = /^#[0-9a-fA-F]{6}$/;

/** A `#rrggbb` colour, else the fallback (the dry run reports it). */
export function colorOr(raw: string, fallback: string): string {
  const c = raw.trim();
  return HEX.test(c) ? c : fallback;
}

/** Empty or blank text -> null; anything else is kept as written. */
export function textOrNull(raw: string): string | null {
  return raw.trim() === '' ? null : raw;
}

/** A parsed itcrm date, or null for the sentinels and for text that is not a date. */
export function dateOrNull(raw: string): Date | null {
  const d = parseItcrmDate(raw);
  return d.ok ? d.value : null;
}

const DECIMAL_LIMIT = 1e10;

/** An amount rounded to 2 dp; null when it cannot be stored (the dry run reports it). */
export function amountOrNull(v: number, decimal: boolean): number | null {
  if (!Number.isFinite(v)) return null;
  const r = round2(v);
  return decimal && Math.abs(r) >= DECIMAL_LIMIT ? null : r;
}

/** The record columns of a Data row (the relations are resolved by the importer). */
export interface RecordColumns {
  title: string | null;
  description: string | null;
  unit: string | null;
  from: string | null;
  to: string | null;
  note: string | null;
  text: string | null;
  footNote: string | null;
  sum: number | null;
  hours: number | null;
  total: number | null;
  date: Date | null;
  start: Date | null;
  end: Date | null;
  allDay: boolean | null;
  createdAt: Date | null;
}

export function recordColumns(d: ItcrmData): RecordColumns {
  const start = dateOrNull(d.remindDate);
  return {
    title: textOrNull(d.textOrder),
    description: textOrNull(d.textType),
    unit: textOrNull(d.idDoc),
    from: textOrNull(d.placeTaken),
    to: textOrNull(d.placeDone),
    note: textOrNull(d.note),
    text: textOrNull(d.bookNote),
    footNote: textOrNull(d.priceNote),
    sum: amountOrNull(d.sum, true),
    hours: amountOrNull(d.hours, false),
    total: amountOrNull(d.totalPrice, true),
    date: dateOrNull(d.date),
    start,
    // The schedule rules: no start clears end and allDay.
    end: start ? dateOrNull(d.remindDateEnd) : null,
    allDay: start ? d.allDay === 1 : null,
    createdAt: dateOrNull(d.addDate),
  };
}

type SnapshotValue = string | number | boolean | null;

/** A template's stored snapshot (README "Record templates"). */
export interface TemplateSnapshot {
  typeId: string;
  fields: Record<string, SnapshotValue>;
  projectIds: string[];
}

/**
 * Data Status 10 -> the `text` of a `record-template` record: the non-amount layout columns
 * keyed by `writeTo` (never creator or owner), and the project link. The amounts stay in the
 * template record's own columns so the amount door masks them.
 */
export function templateSnapshot(
  typeId: string,
  cols: RecordColumns,
  assigneeId: string | null,
  projectIds: string[],
): TemplateSnapshot {
  const fields: Record<string, SnapshotValue> = {};
  for (const f of ITCRM_LAYOUT.fields) {
    const col = f.writeTo;
    if (col === 'ownerId' || col === 'sum' || col === 'hours' || col === 'total') continue;
    if (col === 'assigneeId') {
      fields[col] = assigneeId;
      continue;
    }
    const v = cols[col as keyof RecordColumns];
    fields[col] = v instanceof Date ? v.toISOString() : (v as SnapshotValue);
  }
  return { typeId, fields, projectIds: [...new Set(projectIds)] };
}

/** The label of an imported template: its TextOrder, else a name that says where it came from. */
export function templateLabel(d: ItcrmData): string {
  const t = d.textOrder.trim();
  return t ? t.slice(0, 200) : `itcrm template #${d.id}`;
}

/** itcrm's saved-filter period ids -> the `/data` period presets. */
export const PERIOD_MAP: Readonly<Record<number, string>> = {
  0: 'all',
  99: 'all',
  5: 'today',
  6: 'yesterday',
  7: 'last7',
  1: 'month',
  8: 'past',
  9: 'tomorrow',
  10: 'next7',
  11: 'next30',
  12: 'future',
};

/** The longest saved-filter name lit-crm accepts (`MAX_SAVED_FILTER_NAME`). */
export const MAX_FILTER_NAME = 80;
const MAX_SEARCH = 200;

/** A saved filter in itcrm ids, before the importer remaps them. */
export interface FilterSpec {
  name: string;
  typeIds: number[];
  orderIds: number[];
  /** IDOperator (the record's IDUser) -> `creator`; lit filters on one creator. */
  operatorId: number | null;
  period: string;
  basis: 'date' | 'createdAt' | null;
  sortByDate: boolean;
  text: Record<string, string>;
  search: string;
  /** What could not be carried over, for the dry run. */
  issues: string[];
}

/** In the order the list writes its text params (`TEXT_FILTER_COLUMNS`). */
const FILTER_TEXT: ReadonlyArray<[keyof ItcrmFilter, string]> = [
  ['note', 'note'],
  ['textOrder', 'title'],
  ['textType', 'description'],
  ['bookNote', 'text'],
  ['placeTaken', 'from'],
  ['placeDone', 'to'],
];

export function filterSpec(f: ItcrmFilter): FilterSpec {
  const issues: string[] = [];
  let name = f.name.trim();
  if (name.length > MAX_FILTER_NAME) {
    issues.push(`Name is longer than ${MAX_FILTER_NAME} characters; truncated`);
    name = name.slice(0, MAX_FILTER_NAME);
  }
  const persons = parseIdList(f.personIds).ids;
  if (persons.length)
    issues.push('IDPerson has no /data list filter (there is no ownerId list filter); dropped');
  const operators = parseIdList(f.operatorIds).ids;
  if (operators.length > 1)
    issues.push(`IDOperator lists ${operators.length} users; the list filters on one; dropped`);
  let period = PERIOD_MAP[f.date];
  if (period === undefined) {
    issues.push(`Date preset ${f.date} has no mapping; all dates`);
    period = 'all';
  }
  const text: Record<string, string> = {};
  for (const [key, col] of FILTER_TEXT) {
    const v = String(f[key]).trim();
    if (v) text[col] = v.slice(0, 200);
  }
  let search = f.search.trim();
  if (search.length > MAX_SEARCH) {
    issues.push(`Search is longer than ${MAX_SEARCH} characters; truncated`);
    search = search.slice(0, MAX_SEARCH);
  }
  return {
    name,
    typeIds: parseIdList(f.typeIds).ids,
    orderIds: parseIdList(f.orderIds).ids,
    operatorId: operators.length === 1 ? operators[0] : null,
    period,
    basis: f.dateType === 1 ? 'createdAt' : f.dateType === 2 ? 'date' : null,
    sortByDate: f.dateType === 2,
    text,
    search,
    issues,
  };
}

/** The saved `/data` query of a filter, with lit ids; itcrm ids without a lit id are dropped. */
export function filterQuery(
  spec: FilterSpec,
  ids: {
    types: ReadonlyMap<number, string>;
    projects: ReadonlyMap<number, string>;
    users: ReadonlyMap<number, string>;
  },
): string {
  const p = new URLSearchParams();
  if (spec.sortByDate) p.set('by', 'date');
  for (const t of spec.typeIds) {
    const id = ids.types.get(t);
    if (id) p.append('type', id);
  }
  if (spec.search) p.set('q', spec.search);
  if (spec.period !== 'all') p.set('period', spec.period);
  if (spec.basis === 'createdAt') p.set('basis', 'createdAt');
  for (const o of spec.orderIds) {
    const id = ids.projects.get(o);
    if (id) p.append('project', id);
  }
  const creator = spec.operatorId === null ? undefined : ids.users.get(spec.operatorId);
  if (creator) p.set('creator', creator);
  for (const [col, v] of Object.entries(spec.text)) p.set(`f.${col}`, v);
  return p.toString();
}
