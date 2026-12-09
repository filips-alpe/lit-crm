import { describe, expect, it } from 'vitest';
import {
  arrayFieldErrors,
  buildLayoutSchema,
  buildRecordEditSchema,
  buildRecordFormSchema,
  defaultsFromLayout,
  editBaseJson,
  recordFormDefaults,
  toSaveInput,
  valuesFromRecord,
} from './layout';

describe('defaultsFromLayout', () => {
  it('returns empty object for layout with no fields', () => {
    expect(defaultsFromLayout({ fields: [] })).toEqual({});
  });

  it('seeds each field with its declared defaultValue, ignoring duplicates', () => {
    const result = defaultsFromLayout({
      fields: [
        { id: 'a', label: 'A', kind: 'text', writeTo: 'note', defaultValue: 'hi' },
        { id: 'b', label: 'B', kind: 'number', writeTo: 'sum', defaultValue: 7 },
        { id: 'c', label: 'C', kind: 'text', writeTo: 'note', defaultValue: 'shadowed' },
      ],
    });
    expect(result).toEqual({ note: 'hi', sum: 7 });
  });

  it('omits fields without a defaultValue', () => {
    const result = defaultsFromLayout({
      fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note' }],
    });
    expect(result).toEqual({});
  });

  it('defaults list fields to empty array when no defaultValue is set', () => {
    const result = defaultsFromLayout({
      fields: [{ id: 'a', label: 'A', kind: 'list', writeTo: 'references' }],
    });
    expect(result).toEqual({ references: [] });
  });
});

describe('buildLayoutSchema', () => {
  it('rejects payloads missing a required field', () => {
    const schema = buildLayoutSchema({
      fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note', required: true }],
    });
    const result = schema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('treats an empty string or empty list as missing for a required field', () => {
    const text = buildLayoutSchema({
      fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note', required: true }],
    });
    expect(text.safeParse({ note: '' }).success).toBe(false);
    expect(text.safeParse({ note: 'x' }).success).toBe(true);
    const list = buildLayoutSchema({
      fields: [{ id: 'r', label: 'R', kind: 'list', writeTo: 'references', required: true }],
    });
    expect(list.safeParse({ references: [] }).success).toBe(false);
    expect(list.safeParse({ references: ['a'] }).success).toBe(true);
  });

  it('accepts payloads with all required fields present', () => {
    const schema = buildLayoutSchema({
      fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note', required: true }],
    });
    expect(schema.safeParse({ note: 'hello' }).success).toBe(true);
  });

  it('coerces number fields from string input', () => {
    const schema = buildLayoutSchema({
      fields: [{ id: 'a', label: 'A', kind: 'number', writeTo: 'sum' }],
    });
    const result = schema.safeParse({ sum: '42' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.sum).toBe(42);
  });

  it('validates list fields as string arrays', () => {
    const schema = buildLayoutSchema({
      fields: [{ id: 'a', label: 'A', kind: 'list', writeTo: 'references' }],
    });
    expect(schema.safeParse({ references: ['a', 'b'] }).success).toBe(true);
    expect(schema.safeParse({ references: 'not-an-array' }).success).toBe(false);
  });
});

describe('buildRecordFormSchema', () => {
  it('adds a projectIds string array that defaults to empty', () => {
    const schema = buildRecordFormSchema({
      fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note' }],
    });
    const result = schema.safeParse({ note: 'hi' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.projectIds).toEqual([]);
  });

  it('accepts an explicit projectIds list', () => {
    const schema = buildRecordFormSchema({ fields: [] });
    const result = schema.safeParse({ projectIds: ['p1', 'p2'] });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.projectIds).toEqual(['p1', 'p2']);
  });

  const note = { id: 'a', label: 'A', kind: 'text', writeTo: 'note' } as const;
  const projectIssue = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) =>
    r.error?.issues.find((i) => i.path.join('.') === 'projectIds');

  it('leaves projects optional when the layout sets no rule', () => {
    expect(buildRecordFormSchema({ fields: [note] }).safeParse({}).success).toBe(true);
    expect(
      buildRecordFormSchema({ fields: [note], projects: 'optional' }).safeParse({}).success,
    ).toBe(true);
  });

  it('requires at least one project on the projectIds field when the rule is required', () => {
    const schema = buildRecordFormSchema({ fields: [note], projects: 'required' });
    expect(projectIssue(schema.safeParse({ projectIds: [] }))).toBeDefined();
    // A crafted post that leaves the key out is refused too.
    expect(projectIssue(schema.safeParse({}))).toBeDefined();
    expect(schema.safeParse({ projectIds: ['p1'] }).success).toBe(true);
    expect(schema.safeParse({ projectIds: ['p1', 'p2'] }).success).toBe(true);
  });

  it('requires exactly one project when the rule is exactlyOne', () => {
    const schema = buildRecordFormSchema({ fields: [note], projects: 'exactlyOne' });
    expect(projectIssue(schema.safeParse({ projectIds: [] }))).toBeDefined();
    expect(projectIssue(schema.safeParse({ projectIds: ['p1', 'p2'] }))).toBeDefined();
    expect(schema.safeParse({ projectIds: ['p1'] }).success).toBe(true);
  });

  it('reports the project rule alongside other field errors', () => {
    const schema = buildRecordFormSchema({
      fields: [{ ...note, required: true }],
      projects: 'required',
    });
    const r = schema.safeParse({ projectIds: [] });
    expect(projectIssue(r)).toBeDefined();
    expect(r.error?.issues.some((i) => i.path.join('.') === 'note')).toBe(true);
  });

  it('applies the rule to the edit form too', () => {
    const schema = buildRecordEditSchema({ fields: [note], projects: 'exactlyOne' });
    expect(projectIssue(schema.safeParse({ projectIds: [], _version: 'v' }))).toBeDefined();
    expect(schema.safeParse({ projectIds: ['p1'], _version: 'v' }).success).toBe(true);
  });
});

describe('recordFormDefaults', () => {
  it('seeds layout defaults plus an empty projectIds', () => {
    expect(
      recordFormDefaults({
        fields: [{ id: 'a', label: 'A', kind: 'text', writeTo: 'note', defaultValue: 'hi' }],
      }),
    ).toEqual({ note: 'hi', projectIds: [] });
  });
});

describe('toSaveInput', () => {
  it('maps each field value to its writeTo column', () => {
    const layout = {
      fields: [
        { id: 'a', label: 'A', kind: 'text' as const, writeTo: 'note' },
        { id: 'b', label: 'B', kind: 'number' as const, writeTo: 'sum' },
      ],
    };
    expect(toSaveInput(layout, { note: 'hi', sum: 3 })).toEqual({ note: 'hi', sum: 3 });
  });

  it('passes list field array through unchanged', () => {
    const layout = {
      fields: [{ id: 'a', label: 'A', kind: 'list' as const, writeTo: 'references' }],
    };
    expect(toSaveInput(layout, { references: ['x', 'y'] })).toEqual({ references: ['x', 'y'] });
  });

  it('drops keys not declared in the layout', () => {
    const layout = {
      fields: [{ id: 'a', label: 'A', kind: 'text' as const, writeTo: 'note' }],
    };
    expect(toSaveInput(layout, { note: 'hi', stranger: 'x' })).toEqual({ note: 'hi' });
  });
});

describe('valuesFromRecord', () => {
  it('reads each layout field from its writeTo column on the record', () => {
    const layout = {
      fields: [
        { id: 'a', label: 'A', kind: 'text' as const, writeTo: 'title' },
        { id: 'b', label: 'B', kind: 'number' as const, writeTo: 'sum' },
      ],
    };
    const record = { title: 'Hi', sum: 7, ignored: 'x' };
    expect(valuesFromRecord(layout, record)).toEqual({ title: 'Hi', sum: 7 });
  });

  it('defaults list fields to an empty array when absent or non-array', () => {
    const layout = {
      fields: [{ id: 'a', label: 'A', kind: 'list' as const, writeTo: 'references' }],
    };
    expect(valuesFromRecord(layout, {})).toEqual({ references: [] });
    expect(valuesFromRecord(layout, { references: null })).toEqual({ references: [] });
    expect(valuesFromRecord(layout, { references: ['x'] })).toEqual({ references: ['x'] });
  });

  it('omits null/undefined columns so optional inputs render blank', () => {
    const layout = {
      fields: [
        { id: 'a', label: 'A', kind: 'text' as const, writeTo: 'title' },
        { id: 'b', label: 'B', kind: 'text' as const, writeTo: 'text' },
      ],
    };
    expect(valuesFromRecord(layout, { title: 'set', text: null })).toEqual({ title: 'set' });
  });

  it('passes dates through unchanged', () => {
    const layout = {
      fields: [{ id: 'a', label: 'A', kind: 'date' as const, writeTo: 'date' }],
    };
    const d = new Date('2026-03-04T00:00:00Z');
    expect(valuesFromRecord(layout, { date: d })).toEqual({ date: d });
  });

  it('round-trips with toSaveInput for the editable columns', () => {
    const layout = {
      fields: [
        { id: 'a', label: 'A', kind: 'text' as const, writeTo: 'from' },
        { id: 'b', label: 'B', kind: 'location' as const, writeTo: 'fromGeo' },
        { id: 'c', label: 'C', kind: 'list' as const, writeTo: 'references' },
      ],
    };
    const record = { from: 'B. Franklin', fromGeo: '51.5,-0.1', references: ['r1'] };
    expect(toSaveInput(layout, valuesFromRecord(layout, record))).toEqual(record);
  });
});

describe('editBaseJson', () => {
  it('keeps the columns and the project ids, drops the form meta', () => {
    const json = editBaseJson({
      title: 'A',
      projectIds: ['p2', 'p1'],
      _version: 'v',
      _base: '{}',
    });
    expect(JSON.parse(json)).toEqual({ title: 'A', projectIds: ['p2', 'p1'] });
  });
});

describe('arrayFieldErrors', () => {
  it('reads a plain list or the array-level _errors, and nothing else', () => {
    expect(arrayFieldErrors(['a'])).toEqual(['a']);
    expect(arrayFieldErrors({ _errors: ['b'], 0: ['ignored'] })).toEqual(['b']);
    expect(arrayFieldErrors(undefined)).toEqual([]);
    expect(arrayFieldErrors({ 0: ['x'] })).toEqual([]);
  });
});

describe('all-day toggle (LIT-28)', () => {
  const start = { id: 's', label: 'Start', kind: 'date', writeTo: 'start' } as const;
  const note = { id: 'n', label: 'Note', kind: 'text', writeTo: 'note' } as const;

  it('a schedulable form carries allDay, default false', () => {
    expect(recordFormDefaults({ fields: [start] }).allDay).toBe(false);
    const parsed = buildRecordFormSchema({ fields: [start] }).parse({});
    expect((parsed as Record<string, unknown>).allDay).toBe(false);
  });

  it('a non-schedulable form has no allDay', () => {
    expect('allDay' in recordFormDefaults({ fields: [note] })).toBe(false);
    const parsed = buildRecordFormSchema({ fields: [note] }).parse({ allDay: true });
    expect('allDay' in (parsed as Record<string, unknown>)).toBe(false);
  });

  it('toSaveInput passes the toggle only for a schedulable layout', () => {
    expect(toSaveInput({ fields: [start] }, { start: null, allDay: true }).allDay).toBe(true);
    expect('allDay' in toSaveInput({ fields: [note] }, { note: 'x', allDay: true })).toBe(false);
  });

  it('valuesFromRecord reads the stored allDay for a schedulable layout', () => {
    expect(valuesFromRecord({ fields: [start] }, { start: new Date(), allDay: true }).allDay).toBe(
      true,
    );
    expect(valuesFromRecord({ fields: [start] }, { start: null, allDay: null }).allDay).toBe(false);
    expect('allDay' in valuesFromRecord({ fields: [note] }, { allDay: true })).toBe(false);
  });
});
