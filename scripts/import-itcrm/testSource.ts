/** Synthetic itcrm rows for the importer tests (never real data). */
import type { ItcrmAuditRow, ItcrmData, ItcrmFilter, ItcrmSource, ItcrmUser } from './source';

export const user = (id: number, login: string, over: Partial<ItcrmUser> = {}): ItcrmUser => ({
  id,
  login,
  name: login,
  color: '#000000',
  phone: '',
  addDate: '2023-01-01 00:00:00',
  status: 1,
  ...over,
});

export const data = (id: number, over: Partial<ItcrmData> = {}): ItcrmData => ({
  id,
  idDoc: '',
  userId: 1,
  orderId: 1,
  textOrder: '',
  typeId: 1,
  textType: '',
  sum: 0,
  hours: 0,
  placeTaken: '',
  placeDone: '',
  personId: 0,
  note: '',
  date: '0000-00-00 00:00:00',
  bookNote: '',
  totalPrice: 0,
  priceNote: '',
  addDate: '2024-01-01 10:00:00',
  remindDate: '0000-00-00 00:00:00',
  remindDateEnd: '2000-00-00 00:00:00',
  remindTo: 0,
  status: 1,
  allDay: 0,
  changes: '',
  noteText: '',
  dead: { Hidden: 0, AdminEdit: 0, Noma: 0, Color: '' },
  ...over,
});

/** A `data_auditing` row: the old Data row `rowId` as it was before an update. */
export const audit = (id: number, rowId: number, over: Partial<ItcrmData> = {}): ItcrmAuditRow => ({
  id,
  rowId,
  row: data(rowId, over),
});

export const filter = (id: number, over: Partial<ItcrmFilter> = {}): ItcrmFilter => ({
  id,
  name: `F${id}`,
  date: 0,
  dateType: 0,
  personIds: '0',
  operatorIds: '0',
  orderIds: '0',
  typeIds: '0',
  textOrder: '',
  textType: '',
  note: '',
  bookNote: '',
  placeTaken: '',
  placeDone: '',
  addDate: '2024-01-01 00:00:00',
  status: 1,
  search: '',
  ...over,
});

export const base = (over: Partial<ItcrmSource> = {}): ItcrmSource => ({
  users: [user(1, 'Admin')],
  types: [{ id: 1, code: 'WORK', description: '', addDate: '2023-01-01', status: 1 }],
  orders: [
    {
      id: 1,
      userId: 1,
      code: 'P1',
      description: '',
      color: '#123456',
      addDate: '2023-01-01',
      status: 1,
      changes: '',
    },
  ],
  data: [],
  filters: [],
  dataAuditing: [],
  photoTagger: [],
  skippedTables: [],
  missingTables: [],
  ...over,
});

/** PHP `serialize` of nested JS values (objects become arrays with string keys). */
export function php(v: unknown): string {
  if (typeof v === 'number') return `i:${v};`;
  if (typeof v === 'string') return `s:${new TextEncoder().encode(v).length}:"${v}";`;
  const entries = Object.entries(v as Record<string, unknown>);
  return `a:${entries.length}:{${entries.map(([k, x]) => php(k) + php(x)).join('')}}`;
}

/** itcrm's "old &rarr; new<br/>" field text. */
export const diff = (o: string, n: string) => `${o} &rarr; ${n}<br/>`;
