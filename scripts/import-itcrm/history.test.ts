import { describe, expect, it } from 'vitest';
import { parseChanges, placeholderIds, planHistory, type HistoryIds } from './history';
import { emptySnapshot, planImport } from './plan';
import { audit, base, data, diff, php, user } from './testSource';

const KEY1 = '2024-01-02 12:00:00'; // Riga winter time: 10:00:00Z
const KEY2 = '2024-01-03 12:00:00';
const KEY3 = '2024-01-04 12:00:00';

const ids: HistoryIds = {
  users: new Map([
    [1, 'u-admin'],
    [2, 'u-bob'],
    [3, 'u-carol'],
  ]),
  logins: new Map([
    ['admin', 'u-admin'],
    ['bob', 'u-bob'],
    ['carol', 'u-carol'],
  ]),
  types: new Map([[1, 't1']]),
  typeCodes: new Map([['WORK', 't1']]),
  projects: new Map([
    [1, 'p1'],
    [2, 'p2'],
  ]),
  projectCodes: new Map([
    ['P1', 'p1'],
    ['P2', 'p2'],
  ]),
  records: new Map([
    [10, 'r10'],
    [11, 'r11'],
  ]),
};

const plan = (changes: string, over: Parameters<typeof data>[1] = {}, extra = {}) =>
  planHistory(base({ data: [data(10, { changes, ...over })], ...extra }), ids);

describe('parseChanges', () => {
  it('reads nothing from an empty value, false or a missing history', () => {
    expect(parseChanges('')).toEqual({ ok: true, entries: [] });
    expect(parseChanges('  ')).toEqual({ ok: true, entries: [] });
    expect(parseChanges('b:0;')).toEqual({ ok: true, entries: [] });
  });

  it('reads field diffs and the user, oldest first, splitting on the first arrow', () => {
    const r = parseChanges(
      php({
        [KEY2]: { Note: diff('a', 'b &rarr; c'), User: '2 bob' },
        [KEY1]: { TextOrder: diff('x', 'y'), User: '1 Admin' },
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entries.map((e) => e.key)).toEqual([KEY1, KEY2]);
    expect(r.entries[0].at.toISOString()).toBe('2024-01-02T10:00:00.000Z');
    expect(r.entries[0].user).toBe('1 Admin');
    expect(r.entries[0].fields.get('textorder')).toEqual({ old: 'x', new: 'y' });
    expect(r.entries[1].fields.get('note')).toEqual({ old: 'a', new: 'b &rarr; c' });
  });

  it('reads delete and restore entries by their Status', () => {
    const r = parseChanges(php({ [KEY1]: { User: '1 admin', Status: -1 }, [KEY2]: { Status: 1 } }));
    expect(r.ok && r.entries.map((e) => e.status)).toEqual([-1, 1]);
    expect(r.ok && r.entries[1].user).toBeNull();
  });

  it('reads the fixture shape { field: { old, new } }', () => {
    const r = parseChanges(php({ [KEY1]: { Description: { old: 'Spring Gala', new: 'v2' } } }));
    expect(r.ok && r.entries[0].fields.get('description')).toEqual({
      old: 'Spring Gala',
      new: 'v2',
    });
    expect(r.ok && r.entries[0].user).toBeNull();
  });

  it('refuses what it cannot read, with a reason', () => {
    expect(parseChanges('a:1:{')).toMatchObject({ ok: false });
    expect(parseChanges('i:5;')).toEqual({ ok: false, reason: 'not an array' });
    expect(parseChanges(php({ tomorrow: { Note: diff('a', 'b') } }))).toMatchObject({
      ok: false,
      reason: '"tomorrow" is not a date key',
    });
    expect(parseChanges(php({ [KEY1]: { Note: 'no arrow' } }))).toMatchObject({ ok: false });
    expect(parseChanges(php({ [KEY1]: 'x' }))).toMatchObject({ ok: false });
  });
});

describe('planHistory: Data entries', () => {
  it('writes one UPDATE row per entry with the original time, actor and mapped column', () => {
    const h = plan(php({ [KEY1]: { TextOrder: diff('Old', 'New'), User: '1 Admin' } }), {
      textOrder: 'New',
    });
    expect(h.anomalies).toEqual([]);
    expect(h.rows).toEqual([
      {
        marker: `Data:10:${KEY1}`,
        tableName: 'lit_record',
        entityId: 'r10',
        action: 'UPDATE',
        changed: ['title'],
        data: { title: 'New', ownerId: null, itcrmHistory: `Data:10:${KEY1}` },
        createdAt: new Date('2024-01-02T10:00:00.000Z'),
        actorId: 'u-admin',
      },
    ]);
    expect(h.stats).toMatchObject({ entries: 1, rows: { lit_record: 1 }, noActor: 0 });
  });

  it('maps text, number, date and bool fields from their text', () => {
    const h = plan(
      php({
        [KEY1]: {
          Sum: diff('1', '12.5'),
          Hours: diff('0', '3'),
          Note: diff('a', ''),
          Date: diff('', '2024-03-05 08:30:00'),
          AllDay: diff('0', '1'),
          User: '1 Admin',
        },
      }),
    );
    expect(h.rows[0].changed).toEqual(['allDay', 'date', 'hours', 'note', 'sum']);
    expect(h.rows[0].data).toMatchObject({
      sum: 12.5,
      hours: 3,
      note: null,
      date: '2024-03-05T06:30:00.000Z',
      allDay: true,
    });
  });

  it('maps type codes and delete or restore Status entries', () => {
    const h = plan(
      php({
        [KEY1]: { IDType: diff('HOME', 'WORK'), User: '1 admin' },
        [KEY2]: { User: '2 bob', Status: -1 },
        [KEY3]: { User: '2 bob', Status: 1 },
      }),
    );
    expect(h.rows.map((r) => [r.changed, r.data.typeId ?? r.data.status])).toEqual([
      [['typeId'], 't1'],
      [['status'], 'INACTIVE'],
      [['status'], 'ACTIVE'],
    ]);
    expect(h.rows[1].actorId).toBe('u-bob');
  });

  it('replays the owner backwards: each row carries the owner at that moment', () => {
    const h = plan(
      php({
        [KEY3]: { Note: diff('b', 'c'), User: '1 admin' },
        [KEY2]: { IDPerson: diff('carol', 'bob'), User: '1 admin' },
        [KEY1]: { Note: diff('a', 'b'), User: '1 admin' },
      }),
      { personId: 2, note: 'c' },
    );
    expect(h.anomalies).toEqual([]);
    expect(h.rows.map((r) => r.data.ownerId)).toEqual(['u-carol', 'u-bob', 'u-bob']);
    expect(h.rows[1].changed).toEqual(['ownerId']);
    expect(h.rows[1].data.ownerId).toBe('u-bob');
  });

  it('writes DELETE and INSERT link rows for an IDOrder change', () => {
    const h = plan(php({ [KEY1]: { IDOrder: diff('P1', 'P2'), User: '1 admin' } }), { orderId: 2 });
    expect(h.rows.map((r) => [r.tableName, r.action, r.changed, r.entityId])).toEqual([
      ['lit_project_record', 'DELETE', null, 'r10'],
      ['lit_project_record', 'INSERT', null, 'r10'],
    ]);
    expect(h.rows[0].data).toEqual({
      projectId: 'p1',
      recordId: 'r10',
      itcrmHistory: `Data:10:${KEY1}:del`,
    });
    expect(h.rows[1].data).toMatchObject({ projectId: 'p2', itcrmHistory: `Data:10:${KEY1}:ins` });
    expect(h.stats.rows).toMatchObject({ lit_record: 0, lit_project_record: 2 });
  });

  it('leaves out the empty side of a link change (no project before or after)', () => {
    const h = plan(php({ [KEY1]: { IDOrder: diff('0', 'P2') } }));
    expect(h.rows.map((r) => r.action)).toEqual(['INSERT']);
  });

  it('drops fields with no column and counts them; an entry of only those writes nothing', () => {
    const h = plan(
      php({
        [KEY1]: { Hidden: diff('0', '1'), Color: diff('', '#fff') },
        [KEY2]: { Hidden: diff('1', '0') },
      }),
    );
    expect(h.rows).toEqual([]);
    expect(h.stats.droppedFields).toEqual({ hidden: 2, color: 1 });
  });

  it('resolves the actor by itcrm id, then by login, else null', () => {
    const h = plan(
      php({
        [KEY1]: { Note: diff('a', 'b'), User: '2 renamed' },
        [KEY2]: { Note: diff('b', 'c'), User: '99 carol' },
        [KEY3]: { Note: diff('c', 'd'), User: '99 ghost' },
        '2024-01-05 12:00:00': { Note: diff('d', 'e') },
      }),
    );
    expect(h.rows.map((r) => r.actorId)).toEqual(['u-bob', 'u-carol', null, null]);
    expect(h.stats.noActor).toBe(2);
  });

  it('notes a value it cannot map and keeps the rest of the entry', () => {
    const h = plan(php({ [KEY1]: { Date: diff('', 'soon'), Note: diff('a', 'b') } }));
    expect(h.rows[0].changed).toEqual(['note']);
    expect(h.anomalies).toHaveLength(1);
    expect(h.anomalies[0]).toMatchObject({ table: 'Data', id: 10, kind: 'bad-date' });
  });

  it('counts the history of records that are not imported', () => {
    const h = planHistory(
      base({
        data: [
          data(11, { changes: php({ [KEY1]: { Note: diff('a', 'b') } }) }),
          data(12, { changes: 'b:0;' }),
        ],
      }),
      { ...ids, records: new Map() },
    );
    expect(h.rows).toEqual([]);
    expect(h.stats.notImported).toBe(1);
  });

  it('sorts rows across records and tables by time', () => {
    const src = base({
      data: [
        data(10, { changes: php({ [KEY2]: { Note: diff('a', 'b') } }) }),
        data(11, { changes: php({ [KEY1]: { Note: diff('a', 'b') } }) }),
      ],
      orders: [{ ...base().orders[0], changes: php({ [KEY3]: { Code: diff('P1', 'P1b') } }) }],
    });
    const h = planHistory(src, ids);
    expect(h.rows.map((r) => r.tableName + ':' + r.entityId)).toEqual([
      'lit_record:r11',
      'lit_record:r10',
      'lit_project:p1',
    ]);
  });
});

describe('planHistory: anomalies', () => {
  it('skips a record whose Changes cannot be read, and reports it', () => {
    const h = plan('a:2:{garbage');
    expect(h.rows).toEqual([]);
    expect(h.anomalies).toHaveLength(1);
    expect(h.anomalies[0]).toMatchObject({ table: 'Data', id: 10, kind: 'bad-history' });
    expect(h.stats.skippedHistories).toBe(1);
  });

  it('skips a record with a bad date key', () => {
    const h = plan(php({ nonsense: { Note: diff('a', 'b') } }));
    expect(h.anomalies[0]).toMatchObject({ kind: 'bad-history' });
    expect(h.stats.skippedHistories).toBe(1);
  });

  it('skips the whole record when an owner change names an unknown login', () => {
    const h = plan(
      php({
        [KEY1]: { Note: diff('a', 'b') },
        [KEY2]: { IDPerson: diff('ghost', 'bob') },
      }),
      { personId: 2 },
    );
    expect(h.rows).toEqual([]);
    expect(h.anomalies[0]).toMatchObject({ table: 'Data', id: 10, kind: 'bad-history' });
    expect(h.anomalies[0].detail).toContain('IDPerson');
  });
});

describe('planHistory: data_auditing pairing', () => {
  it('takes the exact values from the snapshot when the field sets match', () => {
    const src = base({
      data: [
        data(10, {
          textOrder: 'B2',
          changes: php({ [KEY1]: { TextOrder: diff('B1', 'B2 (as shown)'), User: '1 admin' } }),
        }),
      ],
      dataAuditing: [audit(1, 10, { textOrder: 'B1' })],
    });
    const h = planHistory(src, ids);
    expect(h.rows[0].data.title).toBe('B2');
    expect(h.stats).toMatchObject({ paired: 1, unpairedSnapshots: 0 });
  });

  it('pairs from the newest end and skips older snapshots that have no entry', () => {
    const src = base({
      data: [
        data(10, {
          textOrder: 'B3',
          changes: php({ [KEY1]: { TextOrder: diff('B2', 'B3'), User: '1 admin' } }),
        }),
      ],
      dataAuditing: [audit(1, 10, { textOrder: 'B1' }), audit(2, 10, { textOrder: 'B2' })],
    });
    const h = planHistory(src, ids);
    expect(h.rows).toHaveLength(1);
    expect(h.stats).toMatchObject({ paired: 1, unpairedSnapshots: 1 });
  });

  it('leaves a snapshot unpaired when the changed fields differ from the entry', () => {
    const src = base({
      data: [
        data(10, {
          textOrder: 'B2',
          changes: php({ [KEY1]: { Note: diff('a', 'b'), User: '1 admin' } }),
        }),
      ],
      dataAuditing: [audit(1, 10, { textOrder: 'B1' })],
    });
    const h = planHistory(src, ids);
    expect(h.rows[0].data).toMatchObject({ note: 'b' });
    expect(h.stats).toMatchObject({ paired: 0, unpairedSnapshots: 1 });
  });

  it('reads the owner from the snapshots when paired', () => {
    const src = base({
      data: [
        data(10, {
          personId: 2,
          changes: php({ [KEY1]: { IDPerson: diff('carol', 'bob'), User: '1 admin' } }),
        }),
      ],
      dataAuditing: [audit(1, 10, { personId: 3 })],
    });
    const h = planHistory(src, ids);
    expect(h.rows[0].data.ownerId).toBe('u-bob');
    expect(h.stats.paired).toBe(1);
  });
});

describe('planHistory: Orders', () => {
  it('writes lit_project rows from the fixture shape, with no actor', () => {
    const h = planHistory(
      base({
        orders: [
          {
            ...base().orders[0],
            changes: php({
              [KEY1]: { Description: { old: 'Spring Gala', new: 'Spring Gala v2' } },
            }),
          },
        ],
      }),
      ids,
    );
    expect(h.rows).toEqual([
      {
        marker: `Orders:1:${KEY1}`,
        tableName: 'lit_project',
        entityId: 'p1',
        action: 'UPDATE',
        changed: ['description'],
        data: { description: 'Spring Gala v2', itcrmHistory: `Orders:1:${KEY1}` },
        createdAt: new Date('2024-01-02T10:00:00.000Z'),
        actorId: null,
      },
    ]);
    expect(h.stats.noActor).toBe(1);
  });

  it('maps Code, Color and Status, drops the rest, skips an unreadable value', () => {
    const o = base().orders[0];
    const h = planHistory(
      base({
        orders: [
          {
            ...o,
            changes: php({
              [KEY1]: {
                Code: diff('P1', 'P1b'),
                Color: diff('#111111', '#222222'),
                Noma: diff('1', '2'),
              },
              [KEY2]: { User: '1 admin', Status: -1 },
            }),
          },
          { ...o, id: 2, code: 'P2', changes: 'a:1:{' },
        ],
      }),
      ids,
    );
    expect(h.rows.map((r) => r.changed)).toEqual([['code', 'color'], ['status']]);
    expect(h.rows[1].data.status).toBe('INACTIVE');
    expect(h.stats.droppedFields).toEqual({ noma: 1 });
    expect(h.anomalies).toHaveLength(1);
    expect(h.anomalies[0]).toMatchObject({ table: 'Orders', id: 2, kind: 'bad-history' });
  });
});

describe('placeholderIds', () => {
  it('covers imported users, types, projects and non-template records', () => {
    const src = base({
      users: [user(1, 'Admin')],
      data: [data(5), data(6, { status: 10 })],
    });
    const p = planImport(src, emptySnapshot(), { admin: 'admin' });
    const p2 = placeholderIds(src, p);
    expect([...p2.users.keys()]).toEqual([1]);
    expect(p2.logins.has('admin')).toBe(true);
    expect(p2.types.has(1)).toBe(true);
    expect(p2.projectCodes.has('P1')).toBe(true);
    expect([...p2.records.keys()]).toEqual([5]);
  });
});
