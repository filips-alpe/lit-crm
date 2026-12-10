import { describe, expect, it } from 'vitest';
import { compare, expectedFromSource, formatVerify, type Expected } from './verify';
import { emptySnapshot, planImport } from './plan';
import { base, data } from './testSource';

const exp = (over: Partial<Expected> = {}): Expected => ({
  counts: new Map([['Data', new Map([['ACTIVE', 2]])]]),
  sums: new Map([['WORK', { rows: 2, Sum: 10, Hours: 1, TotalPrice: 3 }]]),
  ...over,
});

describe('compare', () => {
  it('is ok when counts match and sums agree within rows * 0.005', () => {
    const actual = exp({
      sums: new Map([['WORK', { rows: 2, Sum: 10.009, Hours: 1, TotalPrice: 3 }]]),
    });
    const r = compare(exp(), actual);
    expect(r.ok).toBe(true);
    expect(formatVerify(r)).toMatch(/Verification: OK/);
  });

  it('reports a count mismatch, including a status present on one side only', () => {
    const actual = exp({
      counts: new Map([
        [
          'Data',
          new Map([
            ['ACTIVE', 1],
            ['INACTIVE', 1],
          ]),
        ],
      ]),
    });
    const r = compare(exp(), actual);
    expect(r.ok).toBe(false);
    expect(r.counts.filter((c) => !c.ok).map((c) => c.status)).toEqual(['ACTIVE', 'INACTIVE']);
    expect(formatVerify(r)).toMatch(/MISMATCH/);
  });

  it('reports a sum beyond the tolerance and a row count difference', () => {
    const off = compare(
      exp(),
      exp({ sums: new Map([['WORK', { rows: 2, Sum: 10.5, Hours: 1, TotalPrice: 3 }]]) }),
    );
    expect(off.sums.filter((s) => !s.ok).map((s) => s.field)).toEqual(['Sum']);
    const rows = compare(
      exp(),
      exp({ sums: new Map([['WORK', { rows: 1, Sum: 10, Hours: 1, TotalPrice: 3 }]]) }),
    );
    expect(rows.ok).toBe(false);
  });
});

describe('expectedFromSource', () => {
  it('counts by mapped status, templates apart, sums per type, files on request', () => {
    const src = base({
      data: [
        data(1, { sum: 2.5, hours: 1 }),
        data(2, { status: 0, sum: 1 }),
        data(3, { status: 10, sum: 99 }),
      ],
    });
    const plan = planImport(src, emptySnapshot(), { admin: 'admin' });
    const e = expectedFromSource(src, plan, 4);
    expect(e.counts.get('Data')).toEqual(
      new Map([
        ['ACTIVE', 1],
        ['INACTIVE', 1],
      ]),
    );
    expect(e.counts.get('Templates')).toEqual(new Map([['ACTIVE', 1]]));
    expect(e.counts.get('Files')).toEqual(new Map([['ACTIVE', 4]]));
    expect(e.sums.get('WORK')).toMatchObject({ rows: 2, Sum: 3.5, Hours: 1 });
    expect(expectedFromSource(src, plan).counts.has('Files')).toBe(false);
  });
});
