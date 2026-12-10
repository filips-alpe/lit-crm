import { describe, expect, it } from 'vitest';
import { parseItcrmDate, rigaToUtc } from './dates';

const iso = (raw: string) => {
  const r = parseItcrmDate(raw);
  return r.ok ? (r.value?.toISOString() ?? null) : 'bad';
};

describe('parseItcrmDate', () => {
  it('converts Europe/Riga wall-clock times to UTC (winter +2, summer +3)', () => {
    expect(iso('2024-01-15 10:00:00')).toBe('2024-01-15T08:00:00.000Z');
    expect(iso('2024-07-15 10:00:00')).toBe('2024-07-15T07:00:00.000Z');
    expect(iso('2024-07-15')).toBe('2024-07-14T21:00:00.000Z');
    expect(iso('2024-07-15 10:30')).toBe('2024-07-15T07:30:00.000Z');
  });

  it('handles the DST change days', () => {
    // 2024-03-31 03:00 Riga -> 04:00; 2024-10-27 04:00 -> 03:00.
    expect(iso('2024-03-31 05:00:00')).toBe('2024-03-31T02:00:00.000Z');
    expect(iso('2024-10-27 05:00:00')).toBe('2024-10-27T03:00:00.000Z');
    expect(rigaToUtc(2024, 3, 31, 1).toISOString()).toBe('2024-03-30T23:00:00.000Z');
  });

  it('maps the sentinels and empty values to null', () => {
    for (const raw of [
      '0000-00-00 00:00:00',
      '0000-00-00',
      '2000-00-00 00:00:00',
      '2000-00-00',
      '',
      '  ',
    ]) {
      expect(iso(raw)).toBeNull();
    }
    expect(parseItcrmDate(null)).toEqual({ ok: true, value: null });
  });

  it('reports dates that are not real calendar times', () => {
    for (const raw of [
      '2024-02-30',
      '2024-13-01',
      '2024-00-10',
      '2024-05-00',
      '2024-01-01 24:00:00',
      'yesterday',
      '0999-01-01',
      '2024/01/01',
    ]) {
      expect(iso(raw)).toBe('bad');
    }
  });
});
