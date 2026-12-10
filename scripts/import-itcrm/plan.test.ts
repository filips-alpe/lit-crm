import { describe, expect, it } from 'vitest';
import { emptySnapshot, parseIdList, planImport, type Anomaly } from './plan';
import { base, data, filter, user } from './testSource';

const kinds = (as: Anomaly[]) => as.map((a) => `${a.table}#${a.id ?? '-'} ${a.kind}`);

describe('planImport anomalies', () => {
  it('reports logins that differ only by case; the lowest ID keeps the username', () => {
    const plan = planImport(
      base({ users: [user(3, 'anna'), user(1, 'Admin'), user(2, 'ANNA')] }),
      emptySnapshot(),
      {
        admin: 'admin',
      },
    );
    expect(kinds(plan.anomalies)).toEqual(['Users#3 duplicate-login']);
    expect(plan.anomalies[0].detail).toMatch(/user #2/);
    expect(plan.tables[0]).toMatchObject({ read: 3, create: 2, skipped: 1 });
  });

  it('reports empty required fields, unmapped statuses and unstorable values', () => {
    const plan = planImport(
      base({
        users: [
          user(1, 'Admin'),
          user(2, ''),
          user(3, 'x y'),
          user(4, 'odd', { status: 5, color: 'red' }),
          user(5, 'noname', { name: ' ' }),
        ],
        types: [
          { id: 1, code: 'WORK', description: '', addDate: '2023-01-01', status: 1 },
          { id: 2, code: ' ', description: '', addDate: '2023-01-01', status: 1 },
          { id: 3, code: 'file', description: '', addDate: '2023-01-01', status: 1 },
          { id: 4, code: 'X'.repeat(41), description: '', addDate: '2023-01-01', status: 1 },
          { id: 5, code: 'GONE', description: '', addDate: '2023-01-01', status: 7 },
        ],
      }),
      { ...emptySnapshot(), typeCodes: new Map([['file', { system: true }]]) },
      { admin: 'Admin' },
    );
    expect(kinds(plan.anomalies)).toEqual([
      'Users#2 empty-required',
      'Users#3 unstorable-value',
      'Users#4 unstorable-value',
      'Users#4 unmapped-status',
      'Users#5 empty-required',
      'Types#2 empty-required',
      'Types#3 unstorable-value',
      'Types#4 unstorable-value',
      'Types#5 unmapped-status',
    ]);
    expect(plan.tables.find((t) => t.table === 'Users')).toMatchObject({ create: 2, skipped: 3 });
    expect(plan.tables.find((t) => t.table === 'Types')).toMatchObject({ create: 1, skipped: 4 });
  });

  it('checks Data: dangling ids, bad dates, unmapped status, unstorable amounts, NoteText', () => {
    const plan = planImport(
      base({
        data: [
          data(1, { userId: 9, orderId: 9, remindTo: 8, personId: 7 }),
          data(2, { date: '2024-02-30 10:00:00', remindDate: 'soon' }),
          data(3, { status: 4 }),
          data(4, { typeId: 0 }),
          data(5, { typeId: 42 }),
          data(6, {
            sum: 1e10,
            totalPrice: Number.NaN,
            hours: Number.POSITIVE_INFINITY,
            noteText: 'x',
          }),
          data(7, { status: 10 }),
          data(8, { status: -1, dead: { Hidden: 1, AdminEdit: 0, Noma: 3, Color: '#fff' } }),
        ],
      }),
      emptySnapshot(),
      { admin: 'admin' },
    );
    expect(kinds(plan.anomalies)).toEqual([
      'Data#1 dangling-id',
      'Data#1 dangling-id',
      'Data#1 dangling-id',
      'Data#1 dangling-id',
      'Data#2 bad-date',
      'Data#2 bad-date',
      'Data#3 unmapped-status',
      'Data#4 empty-required',
      'Data#5 dangling-id',
      'Data#6 unstorable-value',
      'Data#6 unstorable-value',
      'Data#6 unstorable-value',
      'Data#6 unstorable-value',
    ]);
    expect(plan.tables.find((t) => t.table === 'Data')).toMatchObject({
      read: 8,
      create: 5,
      skipped: 3,
      note: '1 as record templates',
    });
    expect(plan.templates).toBe(1);
    expect(plan.deadColumns).toEqual({ Hidden: 1, AdminEdit: 0, Noma: 1, Color: 1 });
    // IDPerson 7 is not a user: no owner-only count for it.
    expect(plan.ownerOnly).toEqual([]);
  });

  it('counts owner-only records per person', () => {
    const plan = planImport(
      base({
        users: [user(1, 'Admin'), user(2, 'Bob')],
        data: [
          data(1, { personId: 2 }),
          data(2, { personId: 2 }),
          data(3, { personId: 1 }),
          data(4, { personId: 2, status: 0 }),
          data(5, { personId: 2, status: 7 }),
        ],
      }),
      emptySnapshot(),
      { admin: 'admin' },
    );
    // Status 0 imports as INACTIVE (it counts); an unmapped status is skipped (it does not).
    expect(plan.ownerOnly).toEqual([
      { personId: 1, login: 'admin', records: 1 },
      { personId: 2, login: 'bob', records: 3 },
    ]);
  });

  it('checks Filters id lists and data_auditing rows', () => {
    const plan = planImport(
      base({
        filters: [
          filter(1, { personIds: '1,5', orderIds: 'x', typeIds: '1, 3' }),
          filter(2, { name: '' }),
          filter(3, { status: 4 }),
        ],
        dataAuditing: [{ id: 1, rowId: 99 }],
      }),
      emptySnapshot(),
      { admin: 'admin' },
    );
    expect(kinds(plan.anomalies)).toEqual([
      'Filters#1 dangling-id',
      'Filters#1 unstorable-value',
      'Filters#1 dangling-id',
      'Filters#1 unstorable-value',
      'Filters#2 empty-required',
      'Filters#3 unmapped-status',
      'data_auditing#1 dangling-id',
    ]);
    expect(
      plan.anomalies.some((a) => a.table === 'Filters' && a.detail.startsWith('IDPerson has no')),
    ).toBe(true);
    expect([...plan.imported.filters]).toEqual([1]);
    expect(plan.tables.find((t) => t.table === 'Filters')).toMatchObject({
      read: 3,
      create: 1,
      skipped: 2,
    });
  });

  it('reports a missing or unusable --admin', () => {
    const src = base({ users: [user(1, 'Admin'), user(2, 'old', { status: 0 })] });
    expect(kinds(planImport(src, emptySnapshot(), { admin: null }).anomalies)).toEqual([
      'Users#- no-admin',
    ]);
    expect(kinds(planImport(src, emptySnapshot(), { admin: 'nobody' }).anomalies)).toEqual([
      'Users#- no-admin',
    ]);
    expect(kinds(planImport(src, emptySnapshot(), { admin: 'old' }).anomalies)).toEqual([
      'Users#- no-admin',
    ]);
    expect(planImport(src, emptySnapshot(), { admin: 'ADMIN' }).anomalies).toEqual([]);
    const existing = { ...emptySnapshot(), usernames: new Set(['root']) };
    expect(planImport(src, existing, { admin: 'root' }).anomalies).toEqual([]);
  });

  it('parses Filters id lists', () => {
    expect(parseIdList('0')).toEqual({ ids: [], bad: [] });
    expect(parseIdList('')).toEqual({ ids: [], bad: [] });
    expect(parseIdList('2, 5,,0')).toEqual({ ids: [2, 5], bad: [] });
    expect(parseIdList('2,a')).toEqual({ ids: [2], bad: ['a'] });
  });
});
