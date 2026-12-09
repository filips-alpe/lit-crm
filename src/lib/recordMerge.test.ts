import { describe, expect, it } from 'vitest';
import {
  applyConflictPicks,
  mergeRecordChanges,
  RecordConflictError,
  recordVersion,
  sameValue,
} from './recordMerge';

const base = { title: 'A', text: 'x', date: new Date('2026-01-01T00:00:00.000Z') };

describe('mergeRecordChanges', () => {
  it('merges changes to different fields', () => {
    const r = mergeRecordChanges(base, { ...base, text: 'theirs' }, { title: 'B' });
    expect(r).toEqual({ kind: 'merged', merged: { title: 'B' } });
  });

  it('conflicts when both change the same field differently', () => {
    const r = mergeRecordChanges(base, { ...base, title: 'theirs' }, { title: 'mine', text: 'y' });
    expect(r).toEqual({
      kind: 'conflict',
      conflicts: [{ field: 'title', base: 'A', current: 'theirs', incoming: 'mine' }],
      merged: { text: 'y' },
    });
  });

  it('does not conflict when both made the same change', () => {
    const r = mergeRecordChanges(base, { ...base, title: 'B' }, { title: 'B' });
    expect(r).toEqual({ kind: 'merged', merged: {} });
  });

  it('ignores fields the editor left unchanged', () => {
    const r = mergeRecordChanges(base, { ...base, title: 'theirs' }, { title: 'A' });
    expect(r).toEqual({ kind: 'merged', merged: {} });
  });

  it('compares dates by instant', () => {
    const same = new Date('2026-01-01T00:00:00.000Z');
    expect(sameValue(same, '2026-01-01T00:00:00.000Z')).toBe(true);
    const r = mergeRecordChanges(base, { ...base, date: new Date('2026-02-01') }, { date: same });
    expect(r).toEqual({ kind: 'merged', merged: {} });
  });

  it('treats undefined and null alike', () => {
    expect(sameValue(undefined, null)).toBe(true);
    expect(sameValue(['a'], ['a'])).toBe(true);
    expect(sameValue(['a'], ['b'])).toBe(false);
  });

  it('reports a deleted record', () => {
    expect(mergeRecordChanges(base, null, { title: 'B' })).toEqual({ kind: 'deleted' });
  });
});

describe('RecordConflictError', () => {
  it('carries the current record, clashes and last editor', () => {
    const at = new Date('2026-01-02T00:00:00.000Z');
    const e = new RecordConflictError({
      current: { title: 'theirs' },
      conflicts: [{ field: 'title', base: 'A', current: 'theirs', incoming: 'mine' }],
      lastEditor: { userId: 'u1', at },
    });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('RecordConflictError');
    expect(e.deleted).toBe(false);
    expect(e.conflicts[0].field).toBe('title');
    expect(e.lastEditor).toEqual({ userId: 'u1', at });
  });

  it('flags deletion when there is no current record', () => {
    const e = new RecordConflictError({ current: null });
    expect(e.deleted).toBe(true);
    expect(e.conflicts).toEqual([]);
    expect(e.lastEditor).toBeNull();
  });
});

describe('recordVersion', () => {
  it('is the ISO string with milliseconds', () => {
    expect(recordVersion(new Date('2026-01-01T00:00:00.123Z'))).toBe('2026-01-01T00:00:00.123Z');
  });
});

describe('applyConflictPicks', () => {
  const conflicts = [
    { field: 'title', base: 'a', current: 'theirs', incoming: 'mine' },
    { field: 'note', base: 'x', current: 'ntheirs', incoming: 'nmine' },
  ];
  it('takes the current value for theirs and rebases mine onto the current value', () => {
    const r = applyConflictPicks(
      { title: 'mine', note: 'nmine', other: 1 },
      { title: 'a', note: 'x', other: 0 },
      conflicts,
      { title: 'theirs', note: 'mine' },
    );
    expect(r.values).toEqual({ title: 'theirs', note: 'nmine', other: 1 });
    expect(r.base).toEqual({ title: 'a', note: 'ntheirs', other: 0 });
  });
  it('defaults an unpicked field to mine', () => {
    const r = applyConflictPicks({ title: 'mine' }, { title: 'a' }, [conflicts[0]], {});
    expect(r.values.title).toBe('mine');
    expect(r.base.title).toBe('theirs');
  });
});
