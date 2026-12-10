import { describe, expect, it } from 'vitest';
import { layoutSchema } from '$lib/schemas/types';
import { savedFilterQuery } from '$lib/records/savedFilters';
import {
  amountOrNull,
  colorOr,
  filterQuery,
  filterSpec,
  ITCRM_LAYOUT,
  PERIOD_MAP,
  recordColumns,
  templateLabel,
  templateSnapshot,
} from './mapping';
import { data, filter } from './testSource';

const ids = {
  types: new Map([[1, 'lit-type-1']]),
  projects: new Map([[2, 'lit-project-2']]),
  users: new Map([[3, 'lit-user-3']]),
};

describe('ITCRM_LAYOUT', () => {
  it('is a valid type layout with every itcrm column under its itcrm name', () => {
    const parsed = layoutSchema.safeParse(ITCRM_LAYOUT);
    expect(parsed.success).toBe(true);
    const labels = ITCRM_LAYOUT.fields.map((f) => f.label);
    expect(labels).toContain('TextOrder');
    expect(labels).toContain('IDPerson');
    expect(ITCRM_LAYOUT.fields.find((f) => f.label === 'IDPerson')?.writeTo).toBe('ownerId');
    expect(ITCRM_LAYOUT.fields.find((f) => f.label === 'IDDoc')?.writeTo).toBe('unit');
    expect(ITCRM_LAYOUT.projects).toBe('required');
  });
});

describe('recordColumns', () => {
  it('maps the text fields as the owner decided and blanks to null', () => {
    const c = recordColumns(
      data(1, {
        textOrder: 'T',
        textType: 'D',
        placeTaken: 'A',
        placeDone: 'B',
        note: 'N',
        bookNote: 'BK',
        priceNote: 'PN',
        idDoc: 'kg',
      }),
    );
    expect(c).toMatchObject({
      title: 'T',
      description: 'D',
      from: 'A',
      to: 'B',
      note: 'N',
      text: 'BK',
      footNote: 'PN',
      unit: 'kg',
    });
    expect(recordColumns(data(2)).title).toBeNull();
    expect(recordColumns(data(2)).note).toBeNull();
  });

  it('turns the date sentinels into null, converts Riga time and rounds amounts', () => {
    const c = recordColumns(
      data(1, {
        date: '0000-00-00 00:00:00',
        addDate: '2024-01-15 12:00:00',
        sum: 10.005,
        totalPrice: 1.234,
        hours: 1.5,
      }),
    );
    expect(c.date).toBeNull();
    expect(c.createdAt?.toISOString()).toBe('2024-01-15T10:00:00.000Z');
    expect(c.sum).toBe(10.01);
    expect(c.total).toBe(1.23);
    expect(c.hours).toBe(1.5);
  });

  it('clears end and allDay when there is no start, and keeps them with one', () => {
    const none = recordColumns(data(1, { remindDateEnd: '2024-02-01 10:00:00', allDay: 1 }));
    expect(none.start).toBeNull();
    expect(none.end).toBeNull();
    expect(none.allDay).toBeNull();
    const some = recordColumns(
      data(1, {
        remindDate: '2024-02-01 09:00:00',
        remindDateEnd: '2024-02-01 10:00:00',
        allDay: 1,
      }),
    );
    expect(some.start?.toISOString()).toBe('2024-02-01T07:00:00.000Z');
    expect(some.end?.toISOString()).toBe('2024-02-01T08:00:00.000Z');
    expect(some.allDay).toBe(true);
  });

  it('refuses amounts that cannot be stored', () => {
    expect(amountOrNull(Number.NaN, true)).toBeNull();
    expect(amountOrNull(1e10, true)).toBeNull();
    expect(amountOrNull(1e10, false)).toBe(1e10);
    expect(colorOr('#ABCDEF', '#000000')).toBe('#ABCDEF');
    expect(colorOr('red', '#000000')).toBe('#000000');
  });
});

describe('templateSnapshot', () => {
  it('keeps the non-amount layout columns and never the owner or the amounts', () => {
    const d = data(7, {
      textOrder: 'Tpl',
      sum: 5,
      hours: 2,
      totalPrice: 9,
      personId: 3,
      note: 'n',
    });
    const snap = templateSnapshot('lit-type-1', recordColumns(d), 'lit-user-3', ['p1', 'p1']);
    expect(snap.typeId).toBe('lit-type-1');
    expect(snap.projectIds).toEqual(['p1']);
    expect(snap.fields).toMatchObject({ title: 'Tpl', note: 'n', assigneeId: 'lit-user-3' });
    for (const k of ['sum', 'hours', 'total', 'ownerId'])
      expect(Object.keys(snap.fields)).not.toContain(k);
    expect(templateLabel(d)).toBe('Tpl');
    expect(templateLabel(data(8))).toBe('itcrm template #8');
  });
});

describe('filterSpec and filterQuery', () => {
  it('maps the period presets and reports what cannot be carried over', () => {
    expect(PERIOD_MAP[99]).toBe('all');
    const f = filter(1, { personIds: '3', operatorIds: '3,4', date: 77 });
    const spec = filterSpec(f);
    expect(spec.period).toBe('all');
    expect(spec.operatorId).toBeNull();
    expect(spec.issues).toHaveLength(3);
    expect(filterSpec(filter(2, { date: 1 })).period).toBe('month');
    expect(filterSpec(filter(3, { operatorIds: '3' })).operatorId).toBe(3);
  });

  it('writes ids it knows, drops ids it does not, and leaves savedFilterQuery unchanged', () => {
    for (const date of Object.keys(PERIOD_MAP).map(Number)) {
      for (const dateType of [0, 1, 2]) {
        const spec = filterSpec(
          filter(1, {
            date,
            dateType,
            typeIds: '1,9',
            orderIds: '2,8',
            operatorIds: '3',
            textOrder: 'x',
            note: 'n',
            placeTaken: 'riga',
            bookNote: 'b',
            search: 'needle',
          }),
        );
        const q = filterQuery(spec, ids);
        expect(q).toContain('type=lit-type-1');
        expect(q).not.toContain('9');
        expect(q).toContain('project=lit-project-2');
        expect(q).toContain('creator=lit-user-3');
        expect(q).toContain('q=needle');
        expect(savedFilterQuery(q)).toBe(q);
      }
    }
    expect(filterQuery(filterSpec(filter(1)), ids)).toBe('');
  });
});
