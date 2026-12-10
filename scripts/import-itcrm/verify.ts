/**
 * LIT-35 AC #4: the verification report after a real run. Row counts in the target, by status,
 * against what the plan says the source maps to; and sum(Sum), sum(Hours), sum(TotalPrice) per
 * type against the source, within rounding (each stored amount is rounded to 2 dp, so a type of
 * n rows may differ by up to n * 0.005).
 *
 * Read on the owner connection (the importer's own check, not an app read: no amount door).
 * Templates (Data Status 10) are counted on their own and left out of the per-type sums.
 */
import type { PrismaClient } from '../../generated/prisma/client';
import { plainStatus, userStatus, type ImportPlan } from './plan';
import type { ItcrmSource } from './source';

export interface CountCheck {
  table: 'Users' | 'Types' | 'Orders' | 'Data' | 'Templates' | 'Filters' | 'Files';
  status: string;
  expected: number;
  actual: number;
  ok: boolean;
}

export interface SumCheck {
  type: string;
  field: 'Sum' | 'Hours' | 'TotalPrice';
  rows: number;
  expected: number;
  actual: number;
  ok: boolean;
}

export interface VerifyReport {
  counts: CountCheck[];
  sums: SumCheck[];
  ok: boolean;
}

type Counts = Map<string, Map<string, number>>; // table -> status -> n

function bump(m: Counts, table: string, status: string, n = 1): void {
  const t = m.get(table) ?? new Map<string, number>();
  t.set(status, (t.get(status) ?? 0) + n);
  m.set(table, t);
}

export interface TypeSums {
  rows: number;
  Sum: number;
  Hours: number;
  TotalPrice: number;
}

export interface Expected {
  counts: Counts;
  sums: Map<string, TypeSums>;
}

/** What the source maps to: counts by lit-crm status, and the raw source sums per type code. */
export function expectedFromSource(src: ItcrmSource, plan: ImportPlan, files?: number): Expected {
  const counts: Counts = new Map();
  const { imported } = plan;
  for (const u of src.users)
    if (imported.users.has(u.id)) bump(counts, 'Users', userStatus(u.status) ?? 'INACTIVE');
  const typeCode = new Map<number, string>();
  for (const t of src.types)
    if (imported.types.has(t.id)) {
      typeCode.set(t.id, t.code);
      bump(counts, 'Types', plainStatus(t.status) ?? 'INACTIVE');
    }
  for (const o of src.orders)
    if (imported.orders.has(o.id)) bump(counts, 'Orders', plainStatus(o.status) ?? 'INACTIVE');
  const sums = new Map<string, TypeSums>();
  for (const d of src.data) {
    const status = imported.data.get(d.id);
    if (status === undefined) continue;
    if (status === 'TEMPLATE') {
      bump(counts, 'Templates', 'ACTIVE');
      continue;
    }
    bump(counts, 'Data', status);
    const code = typeCode.get(d.typeId) ?? `#${d.typeId}`;
    const s = sums.get(code) ?? { rows: 0, Sum: 0, Hours: 0, TotalPrice: 0 };
    s.rows++;
    s.Sum += d.sum;
    s.Hours += d.hours;
    s.TotalPrice += d.totalPrice;
    sums.set(code, s);
  }
  for (const f of src.filters)
    if (imported.filters.has(f.id)) bump(counts, 'Filters', plainStatus(f.status) ?? 'INACTIVE');
  if (files !== undefined) bump(counts, 'Files', 'ACTIVE', files);
  return { counts, sums };
}

const TABLES: CountCheck['table'][] = [
  'Users',
  'Types',
  'Orders',
  'Data',
  'Templates',
  'Filters',
  'Files',
];

/** Expected against actual; a status present on one side only counts as 0 on the other. */
export function compare(expected: Expected, actual: Expected): VerifyReport {
  const counts: CountCheck[] = [];
  for (const table of TABLES) {
    const e = expected.counts.get(table);
    const a = actual.counts.get(table);
    if (!e && !a) continue;
    const statuses = [...new Set([...(e?.keys() ?? []), ...(a?.keys() ?? [])])].sort();
    for (const status of statuses) {
      const ex = e?.get(status) ?? 0;
      const ac = a?.get(status) ?? 0;
      counts.push({ table, status, expected: ex, actual: ac, ok: ex === ac });
    }
  }
  const sums: SumCheck[] = [];
  const types = [...new Set([...expected.sums.keys(), ...actual.sums.keys()])].sort();
  for (const type of types) {
    const e = expected.sums.get(type);
    const a = actual.sums.get(type);
    const rows = e?.rows ?? a?.rows ?? 0;
    const tolerance = rows * 0.005 + 1e-6;
    for (const field of ['Sum', 'Hours', 'TotalPrice'] as const) {
      const ex = e?.[field] ?? 0;
      const ac = a?.[field] ?? 0;
      sums.push({
        type,
        field,
        rows,
        expected: ex,
        actual: ac,
        ok: (e?.rows ?? 0) === (a?.rows ?? 0) && Math.abs(ex - ac) <= tolerance,
      });
    }
  }
  return { counts, sums, ok: counts.every((c) => c.ok) && sums.every((s) => s.ok) };
}

/** What the target holds for the imported rows, in the same shape as `expectedFromSource`. */
export async function actualInTarget(
  db: PrismaClient,
  src: ItcrmSource,
  plan: ImportPlan,
  withFiles: boolean,
): Promise<Expected> {
  const counts: Counts = new Map();
  const logins = [...plan.imported.users.values()];
  for (const r of await db.user.groupBy({
    by: ['status'],
    where: { username: { in: logins } },
    _count: true,
  }))
    bump(counts, 'Users', r.status, r._count);
  const typeCodes = src.types.filter((t) => plan.imported.types.has(t.id)).map((t) => t.code);
  for (const r of await db.type.groupBy({
    by: ['status'],
    where: { code: { in: typeCodes } },
    _count: true,
  }))
    bump(counts, 'Types', r.status, r._count);
  const orderCodes = src.orders.filter((o) => plan.imported.orders.has(o.id)).map((o) => o.code);
  for (const r of await db.project.groupBy({
    by: ['status'],
    where: { code: { in: orderCodes } },
    _count: true,
  }))
    bump(counts, 'Orders', r.status, r._count);

  const byRef = await db.$queryRaw<
    { table: string; template: boolean; status: string; n: number }[]
  >`
    SELECT split_part(ref, ':', 2) AS "table", t.code = 'record-template' AS template,
           r.status::text AS status, count(*)::int AS n
    FROM lit_record r JOIN lit_type t ON t.id = r."typeId", unnest(r."references") AS ref
    WHERE ref LIKE 'itcrm:%'
    GROUP BY 1, 2, 3`;
  for (const r of byRef) {
    if (r.table === 'Data') bump(counts, r.template ? 'Templates' : 'Data', r.status, r.n);
    else if (r.table === 'Filters') bump(counts, 'Filters', r.status, r.n);
    else if (r.table === 'file' && withFiles) bump(counts, 'Files', r.status, r.n);
  }

  const sums = new Map<string, TypeSums>();
  const rows = await db.$queryRaw<
    { code: string; rows: number; sum: number | null; hours: number | null; total: number | null }[]
  >`
    SELECT t.code, count(*)::int AS rows, sum(r.sum)::float8 AS sum,
           sum(r.hours)::float8 AS hours, sum(r.total)::float8 AS total
    FROM lit_record r JOIN lit_type t ON t.id = r."typeId"
    WHERE t.code <> 'record-template'
      AND EXISTS (SELECT 1 FROM unnest(r."references") AS ref WHERE ref LIKE 'itcrm:Data:%')
    GROUP BY t.code`;
  for (const r of rows)
    sums.set(r.code, {
      rows: r.rows,
      Sum: r.sum ?? 0,
      Hours: r.hours ?? 0,
      TotalPrice: r.total ?? 0,
    });
  return { counts, sums };
}

export async function verifyImport(
  db: PrismaClient,
  src: ItcrmSource,
  plan: ImportPlan,
  files?: number,
): Promise<VerifyReport> {
  return compare(
    expectedFromSource(src, plan, files),
    await actualInTarget(db, src, plan, files !== undefined),
  );
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));

export function formatVerify(r: VerifyReport): string {
  const out = [
    `Verification: ${r.ok ? 'OK' : 'MISMATCH'}`,
    '  rows by status (expected / actual):',
  ];
  for (const c of r.counts)
    out.push(
      `    ${c.table.padEnd(10)}${c.status.padEnd(10)}${String(c.expected).padStart(6)} /${String(c.actual).padStart(6)}${c.ok ? '' : '  MISMATCH'}`,
    );
  out.push('  sums per type, within rounding (expected / actual):');
  if (!r.sums.length) out.push('    none');
  for (const s of r.sums)
    out.push(
      `    ${s.type.padEnd(12)}${s.field.padEnd(11)}${num(s.expected).padStart(14)} /${num(s.actual).padStart(14)}  (${s.rows} rows)${s.ok ? '' : '  MISMATCH'}`,
    );
  return out.join('\n');
}
