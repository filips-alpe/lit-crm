/**
 * The dry run over the itcrm dev fixture (`~/projects/itcrm/docker/schema.sql` + `seed.sql`,
 * fictional data), loaded into a throwaway SQLite file. Never real itcrm data. Skipped when
 * the itcrm checkout is not next to this one (override with ITCRM_FIXTURE_DIR).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptySnapshot, planImport, type ImportPlan } from './plan';
import { openSource } from './reader';
import { formatPlan } from './report';
import { loadSource, type ItcrmSource } from './source';

const FIXTURE = process.env.ITCRM_FIXTURE_DIR ?? join(homedir(), 'projects/itcrm/docker');
const present = existsSync(join(FIXTURE, 'schema.sql')) && existsSync(join(FIXTURE, 'seed.sql'));

describe.skipIf(!present)('itcrm dev fixture dry run', () => {
  let dir: string;
  let source: ItcrmSource;
  let plan: ImportPlan;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'itcrm-fixture-'));
    const file = join(dir, 'itcrm.sqlite');
    const db = new DatabaseSync(file);
    db.exec(readFileSync(join(FIXTURE, 'schema.sql'), 'utf8'));
    db.exec(readFileSync(join(FIXTURE, 'seed.sql'), 'utf8'));
    db.close();
    const reader = openSource(file);
    expect(reader.kind).toBe('sqlite');
    source = await loadSource(reader);
    reader.close();
    plan = planImport(source, emptySnapshot(), { admin: 'Alice' });
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const table = (name: string) => plan.tables.find((t) => t.table === name);

  it('reads every mapped table and the documented fixture sizes', () => {
    expect(source.missingTables).toEqual([]);
    expect(source.users).toHaveLength(6);
    expect(source.orders).toHaveLength(8);
    expect(source.data).toHaveLength(18);
    expect(source.types.length).toBeGreaterThanOrEqual(8);
    expect(source.users.find((u) => u.login === 'Alice')).toMatchObject({
      status: 99,
      phone: '+1 555-0100',
    });
  });

  it('plans creates into an empty target and counts skips', () => {
    expect(table('Users')).toMatchObject({ read: 6, create: 6, update: 0, skipped: 0 });
    expect(table('Types')).toMatchObject({
      read: source.types.length,
      create: source.types.length,
      skipped: 0,
    });
    expect(table('Orders')).toMatchObject({ read: 8, create: 8, skipped: 0 });
    const unmapped = source.data.filter((d) => ![1, -1, 10].includes(d.status)).length;
    expect(table('Data')).toMatchObject({ read: 18, create: 18 - unmapped, skipped: unmapped });
    expect(table('Filters')).toMatchObject({
      read: source.filters.length,
      create: source.filters.length,
    });
  });

  it('reports the fixture Data rows whose status has no mapping (Status 0)', () => {
    const unmapped = plan.anomalies.filter(
      (a) => a.table === 'Data' && a.kind === 'unmapped-status',
    );
    const zero = source.data.filter((d) => d.status === 0).map((d) => d.id);
    expect(unmapped.map((a) => a.id)).toEqual(zero);
    expect(unmapped[0].detail).toMatch(/Status 0 has no mapping/);
  });

  it('reports owner-only records per person', () => {
    const imported = source.data.filter((d) => [1, -1, 10].includes(d.status) && d.personId !== 0);
    expect(plan.ownerOnly.reduce((n, o) => n + o.records, 0)).toBe(imported.length);
    for (const o of plan.ownerOnly) {
      expect(o.login).toBe(source.users.find((u) => u.id === o.personId)?.login.toLowerCase());
    }
  });

  it('lists the dead tables it skips', () => {
    const skipped = new Map(source.skippedTables.map((s) => [s.table.toLowerCase(), s]));
    for (const t of [
      'noma',
      'nomasauto',
      'parameters',
      'audit',
      'fileindex',
      'session_storage',
      'thumbcache',
      'telegram_users',
    ]) {
      expect(skipped.get(t)?.reason).toBe('dead table');
    }
    expect(skipped.get('noma')?.rows).toBeGreaterThan(0);
  });

  it('turns into updates when the natural keys already exist', () => {
    const snap = emptySnapshot();
    snap.usernames.add('john');
    snap.typeCodes.set('BOUQUET', { system: false });
    snap.projectCodes.add('SPRING-GALA');
    snap.references.add('itcrm:Data:1');
    const again = planImport(source, snap, { admin: 'alice' });
    const t = (name: string) => again.tables.find((x) => x.table === name);
    expect(t('Users')).toMatchObject({ create: 5, update: 1 });
    expect(t('Types')).toMatchObject({ update: 1 });
    expect(t('Orders')).toMatchObject({ create: 7, update: 1 });
    expect(t('Data')?.update).toBe(source.data[0].status === 1 ? 1 : 0);
  });

  it('formats a report that says nothing was written', () => {
    const text = formatPlan(plan, { kind: 'sqlite', path: 'itcrm.sqlite' });
    expect(text).toMatch(/nothing was written/);
    expect(text).toMatch(/^Users\s+6\s+6\s+0\s+0$/m);
    expect(text).toMatch(/\[unmapped-status\] Data #\d+: Status 0 has no mapping/);
    expect(text).toMatch(/owner-only/);
  });
});
