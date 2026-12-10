/**
 * Typed view of an itcrm source: the tables the importer maps, read through an `ItcrmReader`,
 * plus row counts of the tables it skips. Values are coerced, never validated here: the plan
 * (`plan.ts`) reports what cannot be imported.
 */
import type { ItcrmReader, ItcrmRow, ItcrmValue } from './reader';

export interface ItcrmUser {
  id: number;
  login: string;
  name: string;
  color: string;
  phone: string;
  addDate: string;
  status: number;
}

export interface ItcrmType {
  id: number;
  code: string;
  description: string;
  addDate: string;
  status: number;
}

export interface ItcrmOrder {
  id: number;
  userId: number;
  code: string;
  description: string;
  color: string;
  addDate: string;
  status: number;
  changes: string;
}

export interface ItcrmData {
  id: number;
  idDoc: string;
  userId: number;
  orderId: number;
  textOrder: string;
  typeId: number;
  textType: string;
  sum: number;
  hours: number;
  placeTaken: string;
  placeDone: string;
  personId: number;
  note: string;
  date: string;
  bookNote: string;
  totalPrice: number;
  priceNote: string;
  addDate: string;
  remindDate: string;
  remindDateEnd: string;
  remindTo: number;
  status: number;
  allDay: number;
  changes: string;
  noteText: string;
  /** Dead columns (skipped): Hidden, AdminEdit, Noma, Color. */
  dead: { Hidden: number; AdminEdit: number; Noma: number; Color: string };
}

export interface ItcrmFilter {
  id: number;
  name: string;
  date: number;
  dateType: number;
  personIds: string;
  operatorIds: string;
  orderIds: string;
  typeIds: string;
  textOrder: string;
  textType: string;
  note: string;
  bookNote: string;
  placeTaken: string;
  placeDone: string;
  addDate: string;
  status: number;
  search: string;
}

/** A `data_auditing` row: the Data row as it was before an update (no time, no actor). */
export interface ItcrmAuditRow {
  id: number;
  rowId: number;
  /** The old row, shaped like Data (`id` = ID_Row; no Changes, NoteText or Color in it). */
  row: ItcrmData;
}

/** A tag on a row image (`rindubildes/<photoId>.jpg`, photoId = Data ID): pixels on the
 *  800x600 box itcrm shows the image in. `x` is a VARCHAR in itcrm, read as a number. */
export interface ItcrmPhotoTag {
  id: number;
  photoId: number;
  x: number;
  y: number;
  width: number;
  height: number;
  message: string;
}

export interface ItcrmSource {
  users: ItcrmUser[];
  types: ItcrmType[];
  orders: ItcrmOrder[];
  data: ItcrmData[];
  filters: ItcrmFilter[];
  dataAuditing: ItcrmAuditRow[];
  photoTagger: ItcrmPhotoTag[];
  /** Tables read but not imported, with their row counts and why. */
  skippedTables: { table: string; rows: number; reason: string }[];
  /** Mapped tables the source does not have. */
  missingTables: string[];
}

export const MAPPED_TABLES = [
  'Users',
  'Types',
  'Orders',
  'Data',
  'Filters',
  'data_auditing',
  'photo_tagger',
] as const;

/** Tables the ticket names dead, plus itcrm's error log. */
export const DEAD_TABLES: Record<string, string> = {
  noma: 'dead table',
  nomasauto: 'dead table',
  parameters: 'dead table',
  audit: 'dead table',
  telegram_users: 'dead table',
  fileindex: 'dead table',
  session_storage: 'dead table',
  thumbcache: 'dead table',
  error: 'error log',
};

function field(row: ItcrmRow, name: string): ItcrmValue {
  if (name in row) return row[name];
  const key = Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase());
  return key === undefined ? null : row[key];
}

function str(row: ItcrmRow, name: string): string {
  const v = field(row, name);
  return v === null ? '' : String(v);
}

function num(row: ItcrmRow, name: string): number {
  const v = field(row, name);
  if (v === null || v === '') return 0;
  return typeof v === 'number' ? v : Number(v);
}

/** A Data (or data_auditing) row; a column the table lacks reads as its empty value. */
function dataRow(r: ItcrmRow, id: number): ItcrmData {
  return {
    id,
    idDoc: str(r, 'IDDoc'),
    userId: num(r, 'IDUser'),
    orderId: num(r, 'IDOrder'),
    textOrder: str(r, 'TextOrder'),
    typeId: num(r, 'IDType'),
    textType: str(r, 'TextType'),
    sum: num(r, 'Sum'),
    hours: num(r, 'Hours'),
    placeTaken: str(r, 'PlaceTaken'),
    placeDone: str(r, 'PlaceDone'),
    personId: num(r, 'IDPerson'),
    note: str(r, 'Note'),
    date: str(r, 'Date'),
    bookNote: str(r, 'BookNote'),
    totalPrice: num(r, 'TotalPrice'),
    priceNote: str(r, 'PriceNote'),
    addDate: str(r, 'AddDate'),
    remindDate: str(r, 'RemindDate'),
    remindDateEnd: str(r, 'RemindDateEnd'),
    remindTo: num(r, 'RemindTo'),
    status: num(r, 'Status'),
    allDay: num(r, 'allDay'),
    changes: str(r, 'Changes'),
    noteText: str(r, 'NoteText'),
    dead: {
      Hidden: num(r, 'Hidden'),
      AdminEdit: num(r, 'AdminEdit'),
      Noma: num(r, 'Noma'),
      Color: str(r, 'Color'),
    },
  };
}

export async function loadSource(reader: ItcrmReader): Promise<ItcrmSource> {
  const present = await reader.tables();
  const has = (t: string) => present.some((p) => p.toLowerCase() === t.toLowerCase());
  const rows = (t: string) => reader.rows(t);

  const users = (await rows('Users')).map((r) => ({
    id: num(r, 'ID'),
    login: str(r, 'Login'),
    name: str(r, 'Name'),
    color: str(r, 'Color'),
    phone: str(r, 'Phone'),
    addDate: str(r, 'AddDate'),
    status: num(r, 'Status'),
  }));
  const types = (await rows('Types')).map((r) => ({
    id: num(r, 'ID'),
    code: str(r, 'Code'),
    description: str(r, 'Description'),
    addDate: str(r, 'AddDate'),
    status: num(r, 'Status'),
  }));
  const orders = (await rows('Orders')).map((r) => ({
    id: num(r, 'ID'),
    userId: num(r, 'IDUser'),
    code: str(r, 'Code'),
    description: str(r, 'Description'),
    color: str(r, 'Color'),
    addDate: str(r, 'AddDate'),
    status: num(r, 'Status'),
    changes: str(r, 'Changes'),
  }));
  const data = (await rows('Data')).map((r) => dataRow(r, num(r, 'ID')));
  const filters = (await rows('Filters')).map((r) => ({
    id: num(r, 'ID'),
    name: str(r, 'Name'),
    date: num(r, 'Date'),
    dateType: num(r, 'DateType'),
    personIds: str(r, 'IDPerson'),
    operatorIds: str(r, 'IDOperator'),
    orderIds: str(r, 'IDOrder'),
    typeIds: str(r, 'IDType'),
    textOrder: str(r, 'TextOrder'),
    textType: str(r, 'TextType'),
    note: str(r, 'Note'),
    bookNote: str(r, 'BookNote'),
    placeTaken: str(r, 'PlaceTaken'),
    placeDone: str(r, 'PlaceDone'),
    addDate: str(r, 'AddDate'),
    status: num(r, 'Status'),
    search: str(r, 'Search'),
  }));
  const dataAuditing = (await rows('data_auditing')).map((r) => ({
    id: num(r, 'ID'),
    rowId: num(r, 'ID_Row'),
    row: dataRow(r, num(r, 'ID_Row')),
  }));
  const photoTagger = (await rows('photo_tagger')).map((r) => ({
    id: num(r, 'ID'),
    photoId: num(r, 'photoid'),
    x: num(r, 'x'),
    y: num(r, 'y'),
    width: num(r, 'width'),
    height: num(r, 'height'),
    message: str(r, 'message'),
  }));

  const mapped = new Set<string>(MAPPED_TABLES.map((t) => t.toLowerCase()));
  const skippedTables: ItcrmSource['skippedTables'] = [];
  for (const table of present) {
    if (mapped.has(table.toLowerCase())) continue;
    skippedTables.push({
      table,
      rows: (await rows(table)).length,
      reason: DEAD_TABLES[table.toLowerCase()] ?? 'not an itcrm table the importer knows',
    });
  }
  const missingTables = MAPPED_TABLES.filter((t) => !has(t));

  return {
    users,
    types,
    orders,
    data,
    filters,
    dataAuditing,
    photoTagger,
    skippedTables,
    missingTables,
  };
}
