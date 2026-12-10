/**
 * itcrm history -> `lit_history` rows (LIT-35 step 20). Pure: no database access.
 *
 * Sources: the `Changes` column of Data and Orders (a PHP `serialize` of
 * `{ "Y-m-d H:i:s" (Riga local): entry }`, one entry per save, with the acting user) and the
 * `data_auditing` snapshots (the Data row as it was before each update; no time, no actor).
 * An entry is `{ <Field>: "old &rarr; new<br/>", ..., User: "<id> <login>" }` or, for a delete or
 * restore, `{ User, Status: -1 | 1 }`. The dev fixture writes `{ <Field>: { old, new } }` and no
 * User; both shapes are read.
 *
 * What is written (the same shape the live capture trigger writes):
 *  - `lit_record` UPDATE rows: `changed` = the mapped columns, `data` = those values plus
 *    `ownerId` = the owner at that moment (the history door hides a period owned by someone
 *    else through it), replayed backwards from the record's current owner.
 *  - `lit_project_record` DELETE + INSERT rows for an IDOrder change (entityId = the record).
 *  - `lit_project` UPDATE rows for an Orders entry.
 * Every row also carries `itcrmHistory: "<Table>:<id>:<date key>[:del|:ins]"`, the marker that
 * makes a second run create nothing.
 *
 * A `Changes` value that cannot be read, or an entry whose owner change cannot be resolved,
 * skips that record's history and is reported as an anomaly, never dropped silently.
 */
import { parseItcrmDate } from './dates';
import {
  amountOrNull,
  ITCRM_LAYOUT,
  recordColumns,
  textOrNull,
  type RecordColumns,
} from './mapping';
import { isPhpArray, phpUnserialize, PhpUnserializeError, type PhpValue } from './php';
import type { Anomaly, AnomalyKind, ImportPlan } from './plan';
import type { ItcrmData, ItcrmSource } from './source';

export type JsonScalar = string | number | boolean | null;

export interface HistoryRow {
  /** `<Table>:<id>:<date key>[:del|:ins]`: stored as `data.itcrmHistory`. */
  marker: string;
  tableName: 'lit_record' | 'lit_project_record' | 'lit_project';
  entityId: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  /** The mapped columns of an UPDATE; null for a link INSERT or DELETE. */
  changed: string[] | null;
  data: Record<string, JsonScalar>;
  createdAt: Date;
  actorId: string | null;
}

/** The lit-crm ids the history refers to (real ones after the entity import, or placeholders). */
export interface HistoryIds {
  /** itcrm user id -> lit user id (imported users only). */
  users: ReadonlyMap<number, string>;
  /** lower-case login -> lit user id. */
  logins: ReadonlyMap<string, string>;
  /** itcrm type id -> lit type id. */
  types: ReadonlyMap<number, string>;
  /** type code -> lit type id. */
  typeCodes: ReadonlyMap<string, string>;
  /** itcrm Orders id -> lit project id. */
  projects: ReadonlyMap<number, string>;
  /** project code -> lit project id. */
  projectCodes: ReadonlyMap<string, string>;
  /** itcrm Data id -> lit record id (imported, non-template records). */
  records: ReadonlyMap<number, string>;
}

export interface HistoryStats {
  /** `Changes` entries read on imported records and projects. */
  entries: number;
  /** Rows to write, by table. */
  rows: { lit_record: number; lit_project_record: number; lit_project: number };
  /** Entries whose values came exactly from a data_auditing snapshot. */
  paired: number;
  /** data_auditing transitions with no matching entry: skipped (no time, no actor). */
  unpairedSnapshots: number;
  /** Fields of an entry with no lit-crm column, by itcrm field name. */
  droppedFields: Record<string, number>;
  /** Rows whose actor could not be resolved to a lit-crm user. */
  noActor: number;
  /** Records or projects whose whole history was skipped (anomaly). */
  skippedHistories: number;
  /** Records with itcrm history that are not imported (templates, skipped rows). */
  notImported: number;
}

export interface HistoryPlan {
  rows: HistoryRow[];
  stats: HistoryStats;
  anomalies: Anomaly[];
}

// ---------------------------------------------------------------------------------------------
// Reading `Changes`

export interface ChangeField {
  old: string;
  new: string;
}

export interface ChangeEntry {
  /** The date key as written (unique within one Changes value). */
  key: string;
  at: Date;
  /** The raw `User` value ("<id> <login>"), when present. */
  user: string | null;
  /** A delete (-1) or restore (1) entry's Status. */
  status: number | null;
  /** Field changes, keyed by the lower-cased itcrm field name. */
  fields: Map<string, ChangeField>;
}

export type ParsedChanges = { ok: true; entries: ChangeEntry[] } | { ok: false; reason: string };

const ARROW = ' &rarr; ';

function scalarText(v: PhpValue | undefined): string | null {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

/** `old &rarr; new<br/>` -> its two sides (the first arrow splits). */
function splitDiff(raw: string): ChangeField | null {
  const body = raw.endsWith('<br/>') ? raw.slice(0, -5) : raw;
  const at = body.indexOf(ARROW);
  if (at < 0) return null;
  return { old: body.slice(0, at), new: body.slice(at + ARROW.length) };
}

/** A `Changes` value -> its entries, oldest first. An empty value has none. */
export function parseChanges(raw: string): ParsedChanges {
  if (raw.trim() === '') return { ok: true, entries: [] };
  let root: PhpValue;
  try {
    root = phpUnserialize(raw);
  } catch (e) {
    if (e instanceof PhpUnserializeError)
      return { ok: false, reason: `not readable: ${e.message}` };
    throw e;
  }
  // itcrm treats a value that does not unserialize to an array (false) as no history.
  if (root === false) return { ok: true, entries: [] };
  if (!isPhpArray(root)) return { ok: false, reason: 'not an array' };
  const entries: ChangeEntry[] = [];
  for (const [k, v] of root.entries) {
    const key = String(k);
    const date = parseItcrmDate(key);
    if (!date.ok || date.value === null) return { ok: false, reason: `"${key}" is not a date key` };
    if (!isPhpArray(v)) return { ok: false, reason: `entry "${key}" is not an array` };
    const entry: ChangeEntry = { key, at: date.value, user: null, status: null, fields: new Map() };
    for (const [name, value] of v.entries) {
      const field = String(name);
      if (field === 'User') {
        entry.user = scalarText(value);
      } else if (field === 'Status') {
        const n = Number(scalarText(value));
        if (!Number.isInteger(n)) return { ok: false, reason: `entry "${key}" has a bad Status` };
        entry.status = n;
      } else if (typeof value === 'string') {
        const diff = splitDiff(value);
        if (!diff)
          return { ok: false, reason: `entry "${key}" field ${field} is not "old -> new"` };
        entry.fields.set(field.toLowerCase(), diff);
      } else if (isPhpArray(value)) {
        const old = value.entries.find(([n]) => String(n) === 'old')?.[1];
        const next = value.entries.find(([n]) => String(n) === 'new')?.[1];
        const o = scalarText(old);
        const n = scalarText(next);
        if (o === null || n === null)
          return { ok: false, reason: `entry "${key}" field ${field} has no old/new` };
        entry.fields.set(field.toLowerCase(), { old: o, new: n });
      } else {
        return { ok: false, reason: `entry "${key}" field ${field} has an unexpected value` };
      }
    }
    entries.push(entry);
  }
  // Stable: the Riga -> UTC mapping can tie across a clock change; the key order breaks the tie.
  return { ok: true, entries: entries.sort((a, b) => a.at.getTime() - b.at.getTime()) };
}

// ---------------------------------------------------------------------------------------------
// Field mapping

type FieldKind = 'text' | 'date' | 'amount' | 'hours' | 'bool' | 'user' | 'type' | 'order';

interface FieldSpec {
  column: string;
  kind: FieldKind;
}

/** itcrm Data field (lower-case) -> the lit-crm column, from the generated layout. */
const DATA_FIELDS: ReadonlyMap<string, FieldSpec> = (() => {
  const m = new Map<string, FieldSpec>();
  for (const f of ITCRM_LAYOUT.fields) {
    const name = f.label.toLowerCase();
    const kind: FieldKind =
      f.kind === 'text'
        ? 'text'
        : f.kind === 'datetime'
          ? 'date'
          : f.kind === 'user'
            ? 'user'
            : name === 'hours'
              ? 'hours'
              : 'amount';
    m.set(name, { column: f.writeTo, kind });
  }
  m.set('allday', { column: 'allDay', kind: 'bool' });
  m.set('idtype', { column: 'typeId', kind: 'type' });
  m.set('idorder', { column: 'projectId', kind: 'order' });
  return m;
})();

/** The Orders fields that have a project column. */
const ORDER_FIELDS: ReadonlyMap<string, FieldSpec> = new Map<string, FieldSpec>([
  ['code', { column: 'code', kind: 'text' }],
  ['description', { column: 'description', kind: 'text' }],
  ['color', { column: 'color', kind: 'text' }],
]);

/** What a Data row is compared on when pairing entries with data_auditing snapshots. */
const COMPARE: ReadonlyArray<readonly [string, (d: ItcrmData) => string | number]> = [
  ['iddoc', (d) => d.idDoc],
  ['idorder', (d) => d.orderId],
  ['textorder', (d) => d.textOrder],
  ['idtype', (d) => d.typeId],
  ['texttype', (d) => d.textType],
  ['sum', (d) => d.sum],
  ['hours', (d) => d.hours],
  ['placetaken', (d) => d.placeTaken],
  ['placedone', (d) => d.placeDone],
  ['idperson', (d) => d.personId],
  ['note', (d) => d.note],
  ['date', (d) => d.date],
  ['booknote', (d) => d.bookNote],
  ['totalprice', (d) => d.totalPrice],
  ['pricenote', (d) => d.priceNote],
  ['reminddate', (d) => d.remindDate],
  ['reminddateend', (d) => d.remindDateEnd],
  ['remindto', (d) => d.remindTo],
  ['allday', (d) => d.allDay],
  ['status', (d) => d.status],
  // The dead columns still show in a diff: itcrm lists them like any other field.
  ['hidden', (d) => d.dead.Hidden],
  ['adminedit', (d) => d.dead.AdminEdit],
  ['noma', (d) => d.dead.Noma],
];
const COMPARABLE = new Set(COMPARE.map(([n]) => n));

interface Transition {
  before: ItcrmData;
  after: ItcrmData;
  fields: Set<string>;
}

function diffFields(before: ItcrmData, after: ItcrmData): Set<string> {
  const out = new Set<string>();
  for (const [name, get] of COMPARE) if (get(before) !== get(after)) out.add(name);
  return out;
}

function comparableSet(e: ChangeEntry): Set<string> {
  const s = new Set<string>();
  for (const name of e.fields.keys()) if (COMPARABLE.has(name)) s.add(name);
  if (e.status !== null) s.add('status');
  return s;
}

const sameSet = (a: Set<string>, b: Set<string>): boolean =>
  a.size === b.size && [...a].every((x) => b.has(x));

/**
 * Walks the entries and the audited transitions together from the newest end while their field
 * sets match; each matched entry gets its transition. The rest stay unpaired.
 */
function pairEntries(
  entries: ChangeEntry[],
  transitions: Transition[],
): (Transition | undefined)[] {
  const out: (Transition | undefined)[] = new Array<Transition | undefined>(entries.length).fill(
    undefined,
  );
  const comparable = entries
    .map((e, i) => ({ i, set: comparableSet(e) }))
    .filter((x) => x.set.size > 0);
  let a = comparable.length - 1;
  let b = transitions.length - 1;
  while (a >= 0 && b >= 0 && sameSet(comparable[a].set, transitions[b].fields)) {
    out[comparable[a].i] = transitions[b];
    a--;
    b--;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Value mapping

type Resolved<T> = { ok: true; value: T } | { ok: false; why: string };
const ok = <T>(value: T): Resolved<T> => ({ ok: true, value });
const bad = (why: string): Resolved<never> => ({ ok: false, why });

/** A history text value, as the live capture would store the column. */
function scalarFromText(kind: FieldKind, raw: string): Resolved<JsonScalar> {
  switch (kind) {
    case 'text':
      return ok(textOrNull(raw));
    case 'date': {
      const d = parseItcrmDate(raw);
      if (!d.ok) return bad(`"${raw}" is not a date`);
      return ok(d.value ? d.value.toISOString() : null);
    }
    case 'amount':
    case 'hours': {
      const t = raw.trim();
      const n = t === '' ? 0 : Number(t);
      const v = Number.isNaN(n) ? null : amountOrNull(n, kind === 'amount');
      return v === null ? bad(`"${raw}" cannot be stored as an amount`) : ok(v);
    }
    case 'bool':
      return ok(raw.trim() === '1');
    default:
      return bad('not a text value');
  }
}

function scalarFromRow(spec: FieldSpec, row: ItcrmData): JsonScalar {
  const v = recordColumns(row)[spec.column as keyof RecordColumns];
  return v instanceof Date ? v.toISOString() : v;
}

const isEmptyToken = (t: string): boolean => t.trim() === '' || t.trim() === '0';

interface Mapped {
  /** The record (or project) columns the entry changed. */
  columns: Record<string, JsonScalar>;
  /** The owner before the entry, when it changed the owner. */
  ownerBefore: string | null | undefined;
  /** An IDOrder change as project ids (null: none). */
  link: { from: string | null; to: string | null } | null;
  dropped: string[];
  /** Values that could not be resolved (the field is dropped). */
  notes: { kind: AnomalyKind; detail: string }[];
}

type MapResult = { ok: true; mapped: Mapped } | { ok: false; reason: string };

function actorOf(user: string | null, ids: HistoryIds): string | null {
  if (user === null || user.trim() === '') return null;
  const m = /^(\d+)\s+(.+)$/.exec(user.trim());
  if (m) return ids.users.get(Number(m[1])) ?? ids.logins.get(m[2].trim().toLowerCase()) ?? null;
  return ids.logins.get(user.trim().toLowerCase()) ?? null;
}

function statusOf(n: number): 'ACTIVE' | 'INACTIVE' | null {
  if (n === 1) return 'ACTIVE';
  if (n === 0 || n === -1) return 'INACTIVE';
  return null;
}

/** One Data entry -> its record columns, owner change and project move. */
function mapDataEntry(e: ChangeEntry, t: Transition | undefined, ids: HistoryIds): MapResult {
  const mapped: Mapped = {
    columns: {},
    ownerBefore: undefined,
    link: null,
    dropped: [],
    notes: [],
  };
  const lit = (itcrmId: number): string | null =>
    itcrmId ? (ids.users.get(itcrmId) ?? null) : null;
  const login = (tok: string): string | null | undefined =>
    isEmptyToken(tok) ? null : ids.logins.get(tok.trim().toLowerCase());

  if (e.status !== null) {
    const s = statusOf(e.status);
    if (s === null) return { ok: false, reason: `entry "${e.key}" has Status ${e.status}` };
    mapped.columns.status = s;
  }
  for (const [name, f] of e.fields) {
    const spec = DATA_FIELDS.get(name);
    if (!spec) {
      mapped.dropped.push(name);
      continue;
    }
    switch (spec.kind) {
      case 'user': {
        if (spec.column === 'ownerId') {
          // The owner decides who may see this period: never guess it.
          const before = t ? lit(t.before.personId) : login(f.old);
          const after = t ? lit(t.after.personId) : login(f.new);
          if (before === undefined || after === undefined)
            return { ok: false, reason: `entry "${e.key}" names an unknown IDPerson` };
          mapped.ownerBefore = before;
          mapped.columns.ownerId = after;
        } else {
          const after = t ? lit(t.after.remindTo) : login(f.new);
          if (after === undefined)
            mapped.notes.push({
              kind: 'dangling-id',
              detail: `${name} "${f.new}" is not an imported user; field dropped`,
            });
          else mapped.columns[spec.column] = after;
        }
        break;
      }
      case 'type': {
        const tok = f.new.trim();
        const id = t
          ? ids.types.get(t.after.typeId)
          : (ids.typeCodes.get(tok) ??
            (/^\d+$/.test(tok) ? ids.types.get(Number(tok)) : undefined));
        if (id === undefined)
          mapped.notes.push({
            kind: 'dangling-id',
            detail: `IDType "${f.new}" is not an imported type; field dropped`,
          });
        else mapped.columns.typeId = id;
        break;
      }
      case 'order': {
        const side = (tok: string, row: ItcrmData | undefined): string | null | undefined => {
          if (row) return row.orderId ? (ids.projects.get(row.orderId) ?? null) : null;
          if (isEmptyToken(tok)) return null;
          const t2 = tok.trim();
          return (
            ids.projectCodes.get(t2) ??
            (/^\d+$/.test(t2) ? ids.projects.get(Number(t2)) : undefined)
          );
        };
        const from = side(f.old, t?.before);
        const to = side(f.new, t?.after);
        if (from === undefined || to === undefined)
          mapped.notes.push({
            kind: 'dangling-id',
            detail: `IDOrder "${f.old}" -> "${f.new}" names an unknown project; the missing side is left out`,
          });
        mapped.link = { from: from ?? null, to: to ?? null };
        break;
      }
      default: {
        if (t) {
          mapped.columns[spec.column] = scalarFromRow(spec, t.after);
        } else {
          const v = scalarFromText(spec.kind, f.new);
          if (v.ok) mapped.columns[spec.column] = v.value;
          else mapped.notes.push({ kind: 'bad-date', detail: `${name} ${v.why}; field dropped` });
        }
      }
    }
  }
  return { ok: true, mapped };
}

/** One Orders entry -> its project columns. */
function mapOrderEntry(e: ChangeEntry): Mapped {
  const mapped: Mapped = {
    columns: {},
    ownerBefore: undefined,
    link: null,
    dropped: [],
    notes: [],
  };
  if (e.status !== null) {
    const s = statusOf(e.status);
    if (s === null) mapped.notes.push({ kind: 'unmapped-status', detail: `Status ${e.status}` });
    else mapped.columns.status = s;
  }
  for (const [name, f] of e.fields) {
    const spec = ORDER_FIELDS.get(name);
    if (!spec) mapped.dropped.push(name);
    else mapped.columns[spec.column] = textOrNull(f.new);
  }
  return mapped;
}

// ---------------------------------------------------------------------------------------------
// The plan

/** `Data:5:2024-01-01 12:00:00` and friends. */
const markerOf = (table: 'Data' | 'Orders', id: number, key: string, suffix = ''): string =>
  `${table}:${id}:${key}${suffix}`;

const sorted = (columns: Record<string, JsonScalar>): string[] => Object.keys(columns).sort();

export function planHistory(src: ItcrmSource, ids: HistoryIds): HistoryPlan {
  const anomalies: Anomaly[] = [];
  const add = (table: string, id: number, kind: AnomalyKind, detail: string) =>
    anomalies.push({ table, id, kind, detail });
  const stats: HistoryStats = {
    entries: 0,
    rows: { lit_record: 0, lit_project_record: 0, lit_project: 0 },
    paired: 0,
    unpairedSnapshots: 0,
    droppedFields: {},
    noActor: 0,
    skippedHistories: 0,
    notImported: 0,
  };
  const out: { row: HistoryRow; seq: number }[] = [];
  const push = (row: HistoryRow) => {
    out.push({ row, seq: out.length });
    stats.rows[row.tableName]++;
    if (row.actorId === null) stats.noActor++;
  };
  const drop = (names: string[]) => {
    for (const n of names) stats.droppedFields[n] = (stats.droppedFields[n] ?? 0) + 1;
  };

  // ---- Data -> lit_record / lit_project_record rows ----
  const auditsByRow = new Map<number, ItcrmSource['dataAuditing']>();
  for (const a of src.dataAuditing)
    auditsByRow.set(a.rowId, [...(auditsByRow.get(a.rowId) ?? []), a]);

  for (const d of [...src.data].sort((a, b) => a.id - b.id)) {
    const recordId = ids.records.get(d.id);
    const read = parseChanges(d.changes);
    const hasHistory = !read.ok || read.entries.length > 0 || auditsByRow.has(d.id);
    if (!recordId) {
      if (hasHistory) stats.notImported++;
      continue;
    }
    const parsed = read;
    if (!parsed.ok) {
      add('Data', d.id, 'bad-history', `Changes ${parsed.reason}; the record's history is skipped`);
      stats.skippedHistories++;
      continue;
    }
    const entries = parsed.entries;
    stats.entries += entries.length;

    const snapshots = (auditsByRow.get(d.id) ?? []).sort((x, y) => x.id - y.id);
    const chain = [...snapshots.map((s) => s.row), d];
    const transitions: Transition[] = [];
    for (let k = 0; k + 1 < chain.length; k++) {
      const fields = diffFields(chain[k], chain[k + 1]);
      if (fields.size) transitions.push({ before: chain[k], after: chain[k + 1], fields });
    }
    const paired = pairEntries(entries, transitions);
    const pairedCount = paired.filter((p) => p !== undefined).length;

    // Newest to oldest: the owner after each entry is the owner before the one after it.
    let owner: string | null = d.personId ? (ids.users.get(d.personId) ?? null) : null;
    const built: { mapped: Mapped; ownerAfter: string | null }[] = [];
    let failed: string | null = null;
    for (let i = entries.length - 1; i >= 0; i--) {
      const r = mapDataEntry(entries[i], paired[i], ids);
      if (!r.ok) {
        failed = r.reason;
        break;
      }
      built[i] = { mapped: r.mapped, ownerAfter: owner };
      if (r.mapped.ownerBefore !== undefined) owner = r.mapped.ownerBefore;
    }
    if (failed !== null) {
      add('Data', d.id, 'bad-history', `${failed}; the record's history is skipped`);
      stats.skippedHistories++;
      continue;
    }
    stats.paired += pairedCount;
    stats.unpairedSnapshots += transitions.length - pairedCount;

    entries.forEach((e, i) => {
      const { mapped, ownerAfter } = built[i];
      drop(mapped.dropped);
      for (const n of mapped.notes) add('Data', d.id, n.kind, `Changes ${e.key}: ${n.detail}`);
      const actorId = actorOf(e.user, ids);
      const base = { entityId: recordId, createdAt: e.at, actorId };
      if (Object.keys(mapped.columns).length) {
        const marker = markerOf('Data', d.id, e.key);
        push({
          ...base,
          marker,
          tableName: 'lit_record',
          action: 'UPDATE',
          changed: sorted(mapped.columns),
          data: { ...mapped.columns, ownerId: ownerAfter, itcrmHistory: marker },
        });
      }
      if (mapped.link && mapped.link.from !== mapped.link.to) {
        for (const [side, projectId, action] of [
          [':del', mapped.link.from, 'DELETE'],
          [':ins', mapped.link.to, 'INSERT'],
        ] as const) {
          if (projectId === null) continue;
          const marker = markerOf('Data', d.id, e.key, side);
          push({
            ...base,
            marker,
            tableName: 'lit_project_record',
            action,
            changed: null,
            data: { projectId, recordId, itcrmHistory: marker },
          });
        }
      }
    });
  }

  // ---- Orders -> lit_project rows ----
  for (const o of [...src.orders].sort((a, b) => a.id - b.id)) {
    const projectId = ids.projects.get(o.id);
    const parsed = parseChanges(o.changes);
    if (!projectId) {
      if (!parsed.ok || parsed.entries.length > 0) stats.notImported++;
      continue;
    }
    if (!parsed.ok) {
      add(
        'Orders',
        o.id,
        'bad-history',
        `Changes ${parsed.reason}; the project's history is skipped`,
      );
      stats.skippedHistories++;
      continue;
    }
    stats.entries += parsed.entries.length;
    for (const e of parsed.entries) {
      const mapped = mapOrderEntry(e);
      drop(mapped.dropped);
      for (const n of mapped.notes) add('Orders', o.id, n.kind, `Changes ${e.key}: ${n.detail}`);
      if (!Object.keys(mapped.columns).length) continue;
      const marker = markerOf('Orders', o.id, e.key);
      push({
        marker,
        tableName: 'lit_project',
        entityId: projectId,
        action: 'UPDATE',
        changed: sorted(mapped.columns),
        data: { ...mapped.columns, itcrmHistory: marker },
        createdAt: e.at,
        actorId: actorOf(e.user, ids),
      });
    }
  }

  // Insert order is the order the door shows: by time, ties by the order they were built.
  out.sort((a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime() || a.seq - b.seq);
  return { rows: out.map((x) => x.row), stats, anomalies };
}

/** Placeholder ids for the dry run: nothing exists in the target yet, only the counts matter. */
export function placeholderIds(src: ItcrmSource, plan: ImportPlan): HistoryIds {
  const users = new Map<number, string>();
  const logins = new Map<string, string>();
  for (const [id, username] of plan.imported.users) {
    users.set(id, `user:${id}`);
    logins.set(username, `user:${id}`);
  }
  const types = new Map<number, string>();
  const typeCodes = new Map<string, string>();
  for (const t of src.types)
    if (plan.imported.types.has(t.id)) {
      types.set(t.id, `type:${t.id}`);
      typeCodes.set(t.code.trim(), `type:${t.id}`);
    }
  const projects = new Map<number, string>();
  const projectCodes = new Map<string, string>();
  for (const o of src.orders)
    if (plan.imported.orders.has(o.id)) {
      projects.set(o.id, `project:${o.id}`);
      projectCodes.set(o.code.trim(), `project:${o.id}`);
    }
  const records = new Map<number, string>();
  for (const [id, status] of plan.imported.data)
    if (status !== 'TEMPLATE') records.set(id, `record:${id}`);
  return { users, logins, types, typeCodes, projects, projectCodes, records };
}
