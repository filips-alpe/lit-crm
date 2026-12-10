/**
 * The dry-run plan (LIT-35 AC #2): what a real import would create, update and skip per table,
 * and every anomaly found on the way. Pure: it reads an `ItcrmSource` and a snapshot of the
 * target's natural keys, and writes nothing.
 */
import { parseItcrmDate } from './dates';
import { filterSpec } from './mapping';
import type { ItcrmData, ItcrmSource } from './source';

export interface TargetSnapshot {
  /** Usernames (lit usernames are stored lower-case by the importer). */
  usernames: Set<string>;
  /** Type code -> whether it is a built-in system type. */
  typeCodes: Map<string, { system: boolean }>;
  projectCodes: Set<string>;
  /** `itcrm:<Table>:<id>` references already on records. */
  references: Set<string>;
}

export const emptySnapshot = (): TargetSnapshot => ({
  usernames: new Set(),
  typeCodes: new Map(),
  projectCodes: new Set(),
  references: new Set(),
});

export type AnomalyKind =
  | 'dangling-id'
  | 'duplicate-login'
  | 'empty-required'
  | 'bad-date'
  | 'unmapped-status'
  | 'unstorable-value'
  | 'no-admin'
  | 'bad-history';

export interface Anomaly {
  table: string;
  id: number | null;
  kind: AnomalyKind;
  detail: string;
}

export interface TablePlan {
  table: string;
  read: number;
  create: number;
  update: number;
  skipped: number;
  note?: string;
}

export interface OwnerOnly {
  personId: number;
  login: string | null;
  records: number;
}

/** The source rows a real import writes (everything the plan does not skip). */
export interface ImportedIds {
  /** itcrm user id -> lower-case username. */
  users: Map<number, string>;
  types: Set<number>;
  orders: Set<number>;
  /** itcrm Data id -> its mapped status. */
  data: Map<number, MappedStatus>;
  filters: Set<number>;
}

export interface ImportPlan {
  tables: TablePlan[];
  imported: ImportedIds;
  anomalies: Anomaly[];
  /** IDPerson -> ownerId: records that become visible to that person alone, per person. */
  ownerOnly: OwnerOnly[];
  /** Templates (Data Status 10) among the records that would be imported. */
  templates: number;
  skippedTables: ItcrmSource['skippedTables'];
  missingTables: string[];
  /** Dead Data columns and how many rows carry a non-default value in each. */
  deadColumns: Record<keyof ItcrmData['dead'], number>;
}

export type MappedStatus = 'ACTIVE' | 'INACTIVE' | 'TEMPLATE';

export function userStatus(s: number): MappedStatus | null {
  if (s === 1 || s === 99) return 'ACTIVE';
  if (s === 0 || s === -1) return 'INACTIVE';
  return null;
}

/** Types, Orders and Filters: itcrm lists only Status 1; 0 and -1 are hidden. */
export function plainStatus(s: number): MappedStatus | null {
  if (s === 1) return 'ACTIVE';
  if (s === 0 || s === -1) return 'INACTIVE';
  return null;
}

/** Data: 1 -> ACTIVE; 0 (hidden in itcrm) and -1 -> INACTIVE (owner decision); 10 -> template. */
export function dataStatus(s: number): MappedStatus | null {
  if (s === 1) return 'ACTIVE';
  if (s === 0 || s === -1) return 'INACTIVE';
  if (s === 10) return 'TEMPLATE';
  return null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const USERNAME_MAX = 64;
const TYPE_CODE_MAX = 40;
/** Decimal(12, 2): |value| must stay below 10^10 after rounding to 2 dp. */
const DECIMAL_LIMIT = 1e10;

export const round2 = (v: number): number => Math.round(v * 100) / 100;

export function itcrmRef(table: string, id: number): string {
  return `itcrm:${table}:${id}`;
}

/** Parses a Filters id list ("0", "", "2,5"): ids, and the parts that are not ids. */
export function parseIdList(raw: string): { ids: number[]; bad: string[] } {
  const ids: number[] = [];
  const bad: string[] = [];
  for (const part of raw.split(',').map((p) => p.trim())) {
    if (part === '' || part === '0') continue;
    if (/^\d+$/.test(part)) ids.push(Number(part));
    else bad.push(part);
  }
  return { ids, bad };
}

export function planImport(
  src: ItcrmSource,
  target: TargetSnapshot,
  opts: { admin: string | null },
): ImportPlan {
  const anomalies: Anomaly[] = [];
  const add = (table: string, id: number | null, kind: AnomalyKind, detail: string) =>
    anomalies.push({ table, id, kind, detail });
  const tables: TablePlan[] = [];

  const checkDate = (table: string, id: number, col: string, raw: string) => {
    if (!parseItcrmDate(raw).ok) add(table, id, 'bad-date', `${col} "${raw}" is not a date`);
  };
  const checkColor = (table: string, id: number, raw: string) => {
    if (raw.trim() !== '' && !HEX.test(raw.trim()))
      add(table, id, 'unstorable-value', `Color "${raw}" is not #rrggbb; the default is used`);
  };

  // Users: lower-cased logins, case duplicates reported (the lowest ID keeps the username).
  const userIds = new Set(src.users.map((u) => u.id));
  const importedUsers = new Map<number, string>();
  const byLogin = new Map<string, number[]>();
  for (const u of src.users) {
    const key = u.login.trim().toLowerCase();
    if (key) byLogin.set(key, [...(byLogin.get(key) ?? []), u.id]);
  }
  let uCreate = 0;
  let uUpdate = 0;
  for (const u of [...src.users].sort((a, b) => a.id - b.id)) {
    const username = u.login.trim().toLowerCase();
    checkDate('Users', u.id, 'AddDate', u.addDate);
    checkColor('Users', u.id, u.color);
    if (!username) {
      add('Users', u.id, 'empty-required', 'Login is empty; user skipped');
      continue;
    }
    if (username.length > USERNAME_MAX || /\s/.test(username)) {
      add(
        'Users',
        u.id,
        'unstorable-value',
        `Login "${u.login}" has spaces or is too long; user skipped`,
      );
      continue;
    }
    const same = byLogin.get(username) ?? [];
    const keeper = Math.min(...same);
    if (same.length > 1 && keeper !== u.id) {
      add(
        'Users',
        u.id,
        'duplicate-login',
        `Login "${u.login}" differs only by case from user #${keeper}; skipped, not merged`,
      );
      continue;
    }
    if (userStatus(u.status) === null) {
      add('Users', u.id, 'unmapped-status', `Status ${u.status} has no mapping; user skipped`);
      continue;
    }
    if (!u.name.trim()) add('Users', u.id, 'empty-required', 'Name is empty; the login is used');
    importedUsers.set(u.id, username);
    if (target.usernames.has(username)) uUpdate++;
    else uCreate++;
  }
  tables.push(row('Users', src.users.length, uCreate, uUpdate));

  // --admin: required for a real run; the run fails if no admin would exist.
  if (!opts.admin) {
    add('Users', null, 'no-admin', '--admin <login> is required for a real run');
  } else {
    const wanted = opts.admin.trim().toLowerCase();
    const src_ = src.users.find((u) => importedUsers.get(u.id) === wanted);
    const active = src_ ? userStatus(src_.status) === 'ACTIVE' : target.usernames.has(wanted);
    if (!active)
      add(
        'Users',
        null,
        'no-admin',
        `--admin "${opts.admin}" is not an active imported or existing user; no admin would exist`,
      );
  }

  // Types: matched on code; never onto a built-in system type.
  const typeIds = new Set(src.types.map((t) => t.id));
  const importedTypes = new Set<number>();
  let tCreate = 0;
  let tUpdate = 0;
  for (const t of src.types) {
    const code = t.code.trim();
    checkDate('Types', t.id, 'AddDate', t.addDate);
    if (!code) {
      add('Types', t.id, 'empty-required', 'Code is empty; type skipped');
      continue;
    }
    if (code.length > TYPE_CODE_MAX) {
      add(
        'Types',
        t.id,
        'unstorable-value',
        `Code "${code}" is longer than ${TYPE_CODE_MAX}; type skipped`,
      );
      continue;
    }
    if (target.typeCodes.get(code)?.system) {
      add(
        'Types',
        t.id,
        'unstorable-value',
        `Code "${code}" is a built-in system type; type skipped`,
      );
      continue;
    }
    if (plainStatus(t.status) === null) {
      add('Types', t.id, 'unmapped-status', `Status ${t.status} has no mapping; type skipped`);
      continue;
    }
    importedTypes.add(t.id);
    if (target.typeCodes.has(code)) tUpdate++;
    else tCreate++;
  }
  tables.push(row('Types', src.types.length, tCreate, tUpdate));

  // Orders -> projects, matched on code.
  const orderIds = new Set(src.orders.map((o) => o.id));
  const importedOrders = new Set<number>();
  let oCreate = 0;
  let oUpdate = 0;
  for (const o of src.orders) {
    const code = o.code.trim();
    checkDate('Orders', o.id, 'AddDate', o.addDate);
    checkColor('Orders', o.id, o.color);
    if (o.userId !== 0 && !userIds.has(o.userId))
      add('Orders', o.id, 'dangling-id', `IDUser ${o.userId} is not in Users; no creator`);
    if (!code) {
      add('Orders', o.id, 'empty-required', 'Code is empty; project skipped');
      continue;
    }
    if (plainStatus(o.status) === null) {
      add('Orders', o.id, 'unmapped-status', `Status ${o.status} has no mapping; project skipped`);
      continue;
    }
    importedOrders.add(o.id);
    if (target.projectCodes.has(code)) oUpdate++;
    else oCreate++;
  }
  tables.push(row('Orders', src.orders.length, oCreate, oUpdate));

  // Data -> records, matched on their itcrm reference.
  const dataIds = new Set(src.data.map((d) => d.id));
  const deadColumns = { Hidden: 0, AdminEdit: 0, Noma: 0, Color: 0 };
  const owners = new Map<number, number>();
  const importedData = new Map<number, MappedStatus>();
  let dCreate = 0;
  let dUpdate = 0;
  let templates = 0;
  for (const d of src.data) {
    if (d.dead.Hidden !== 0) deadColumns.Hidden++;
    if (d.dead.AdminEdit !== 0) deadColumns.AdminEdit++;
    if (d.dead.Noma !== 0) deadColumns.Noma++;
    if (d.dead.Color.trim() !== '') deadColumns.Color++;
    checkDate('Data', d.id, 'Date', d.date);
    checkDate('Data', d.id, 'AddDate', d.addDate);
    checkDate('Data', d.id, 'RemindDate', d.remindDate);
    checkDate('Data', d.id, 'RemindDateEnd', d.remindDateEnd);
    for (const [col, v] of [
      ['IDUser', d.userId],
      ['RemindTo', d.remindTo],
      ['IDPerson', d.personId],
    ] as const) {
      if (v !== 0 && !userIds.has(v))
        add('Data', d.id, 'dangling-id', `${col} ${v} is not in Users; left empty`);
    }
    if (d.orderId !== 0 && !orderIds.has(d.orderId))
      add('Data', d.id, 'dangling-id', `IDOrder ${d.orderId} is not in Orders; no project link`);
    for (const [col, v] of [
      ['Sum', d.sum],
      ['TotalPrice', d.totalPrice],
    ] as const) {
      if (!Number.isFinite(v) || Math.abs(round2(v)) >= DECIMAL_LIMIT)
        add('Data', d.id, 'unstorable-value', `${col} ${v} does not fit decimal(12,2)`);
    }
    if (!Number.isFinite(d.hours))
      add('Data', d.id, 'unstorable-value', `Hours ${d.hours} is not a number`);
    if (d.noteText.trim() !== '')
      add(
        'Data',
        d.id,
        'unstorable-value',
        'NoteText has a value and no lit-crm field is mapped to it',
      );
    if (d.typeId === 0) {
      add('Data', d.id, 'empty-required', 'IDType is empty; record skipped');
      continue;
    }
    if (!typeIds.has(d.typeId)) {
      add('Data', d.id, 'dangling-id', `IDType ${d.typeId} is not in Types; record skipped`);
      continue;
    }
    if (!importedTypes.has(d.typeId)) {
      add('Data', d.id, 'dangling-id', `IDType ${d.typeId} is skipped; record skipped`);
      continue;
    }
    const status = dataStatus(d.status);
    if (status === null) {
      add('Data', d.id, 'unmapped-status', `Status ${d.status} has no mapping; record skipped`);
      continue;
    }
    importedData.set(d.id, status);
    if (status === 'TEMPLATE') templates++;
    if (d.personId !== 0 && userIds.has(d.personId))
      owners.set(d.personId, (owners.get(d.personId) ?? 0) + 1);
    if (target.references.has(itcrmRef('Data', d.id))) dUpdate++;
    else dCreate++;
  }
  tables.push({
    ...row('Data', src.data.length, dCreate, dUpdate),
    note: templates ? `${templates} as record templates` : undefined,
  });

  // Filters -> saved-filter records, matched on their itcrm reference.
  const importedFilters = new Set<number>();
  let fCreate = 0;
  let fUpdate = 0;
  for (const f of src.filters) {
    checkDate('Filters', f.id, 'AddDate', f.addDate);
    for (const [col, raw, known] of [
      ['IDPerson', f.personIds, userIds],
      ['IDOperator', f.operatorIds, userIds],
      ['IDOrder', f.orderIds, orderIds],
      ['IDType', f.typeIds, typeIds],
    ] as const) {
      const { ids, bad } = parseIdList(raw);
      for (const b of bad)
        add('Filters', f.id, 'unstorable-value', `${col} list has "${b}", not an id`);
      for (const id of ids)
        if (!known.has(id))
          add(
            'Filters',
            f.id,
            'dangling-id',
            `${col} ${id} does not exist; dropped from the filter`,
          );
    }
    if (!f.name.trim()) {
      add('Filters', f.id, 'empty-required', 'Name is empty; filter skipped');
      continue;
    }
    if (plainStatus(f.status) === null) {
      add('Filters', f.id, 'unmapped-status', `Status ${f.status} has no mapping; filter skipped`);
      continue;
    }
    for (const issue of filterSpec(f).issues) add('Filters', f.id, 'unstorable-value', issue);
    importedFilters.add(f.id);
    if (target.references.has(itcrmRef('Filters', f.id))) fUpdate++;
    else fCreate++;
  }
  tables.push(row('Filters', src.filters.length, fCreate, fUpdate));

  // History and photo tags are planned by later steps; here they are read and checked.
  for (const a of src.dataAuditing)
    if (!dataIds.has(a.rowId))
      add('data_auditing', a.id, 'dangling-id', `ID_Row ${a.rowId} is not in Data`);
  tables.push({
    table: 'data_auditing',
    read: src.dataAuditing.length,
    create: 0,
    update: 0,
    skipped: 0,
    note: 'pairs history entries, see History',
  });
  tables.push({
    table: 'photo_tagger',
    read: src.photoTagger.length,
    create: 0,
    update: 0,
    skipped: 0,
    note: 'imported as annotations on row images with --files, see Files',
  });

  const ownerOnly = [...owners.entries()]
    .map(([personId, records]) => ({
      personId,
      login: importedUsers.get(personId) ?? null,
      records,
    }))
    .sort((a, b) => a.personId - b.personId);

  return {
    tables,
    imported: {
      users: importedUsers,
      types: importedTypes,
      orders: importedOrders,
      data: importedData,
      filters: importedFilters,
    },
    anomalies,
    ownerOnly,
    templates,
    skippedTables: src.skippedTables,
    missingTables: src.missingTables,
    deadColumns,
  };
}

function row(table: string, read: number, create: number, update: number): TablePlan {
  return { table, read, create, update, skipped: read - create - update };
}
