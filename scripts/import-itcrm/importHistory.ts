/**
 * The itcrm history import (LIT-35 step 20), on the owner connection from `target.ts`, after the
 * entity import. The pure part is `history.ts`; this file resolves the real lit-crm ids from the
 * database, skips the rows a previous run already wrote (their `data.itcrmHistory` marker) and
 * writes the rest in chronological order in ONE transaction.
 *
 * The three capture triggers (`lit_record_history`, `lit_project_record_history`,
 * `lit_project_history`) are disabled inside that transaction and enabled again before it
 * commits, as the BATON design says. The import only writes `lit_history`, which none of them
 * fire for, so the rows are exactly the ones planned. Afterwards (also when nothing was written)
 * the three are checked to be enabled (`tgenabled = 'O'`); anything else is an error.
 */
import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import { ImportFailedError, existingRefs, type Op, type TableResult } from './importEntities';
import { planHistory, type HistoryIds, type HistoryPlan, type HistoryRow } from './history';
import type { ImportPlan } from './plan';
import type { ItcrmSource } from './source';

const TRIGGERS: ReadonlyArray<readonly [string, string]> = [
  ['lit_record', 'lit_record_history'],
  ['lit_project_record', 'lit_project_record_history'],
  ['lit_project', 'lit_project_history'],
];

const CHUNK = 1000;

export interface HistoryOptions {
  /** The entity import's results (carried in a failure, like the entity import's). */
  done: TableResult[];
  /** Test hook: called with the ops before they run; may append to them. */
  onBatch?: (ops: Op[]) => void;
}

export interface HistoryResult {
  created: number;
  alreadyThere: number;
  /** Rows created, by table. */
  byTable: Record<HistoryRow['tableName'], number>;
  plan: HistoryPlan;
}

/** The lit-crm ids of everything the entity import wrote, keyed the way history refers to them. */
export async function historyIds(
  db: PrismaClient,
  src: ItcrmSource,
  plan: ImportPlan,
): Promise<HistoryIds> {
  const litUsers = new Map<string, string>();
  for (const u of await db.user.findMany({ select: { id: true, username: true } }))
    litUsers.set(u.username.toLowerCase(), u.id);
  const users = new Map<number, string>();
  for (const [itcrmId, username] of plan.imported.users) {
    const id = litUsers.get(username);
    if (id) users.set(itcrmId, id);
  }

  const litTypes = new Map<string, string>();
  for (const t of await db.type.findMany({ select: { id: true, code: true } }))
    litTypes.set(t.code, t.id);
  const types = new Map<number, string>();
  const typeCodes = new Map<string, string>();
  for (const t of src.types) {
    if (!plan.imported.types.has(t.id)) continue;
    const id = litTypes.get(t.code.trim());
    if (!id) continue;
    types.set(t.id, id);
    typeCodes.set(t.code.trim(), id);
  }

  const litProjects = new Map<string, string>();
  for (const p of await db.project.findMany({ select: { id: true, code: true } }))
    litProjects.set(p.code, p.id);
  const projects = new Map<number, string>();
  const projectCodes = new Map<string, string>();
  for (const o of src.orders) {
    if (!plan.imported.orders.has(o.id)) continue;
    const id = litProjects.get(o.code.trim());
    if (!id) continue;
    projects.set(o.id, id);
    projectCodes.set(o.code.trim(), id);
  }

  const records = new Map<number, string>();
  for (const [ref, id] of await existingRefs(db, 'Data')) {
    const itcrmId = Number(ref.slice('itcrm:Data:'.length));
    const status = plan.imported.data.get(itcrmId);
    if (status !== undefined && status !== 'TEMPLATE') records.set(itcrmId, id);
  }
  return { users, logins: litUsers, types, typeCodes, projects, projectCodes, records };
}

async function existingMarkers(db: PrismaClient): Promise<Set<string>> {
  const rows = await db.$queryRaw<{ m: string }[]>`
    SELECT data ->> 'itcrmHistory' AS m FROM lit_history WHERE data ->> 'itcrmHistory' IS NOT NULL`;
  return new Set(rows.map((r) => r.m));
}

/** The capture triggers that exist and are enabled, as `<table>.<trigger>`. */
async function enabledTriggers(db: PrismaClient): Promise<Set<string>> {
  const names = TRIGGERS.map(([, t]) => t);
  const rows = await db.$queryRaw<{ relname: string; tgname: string; enabled: string }[]>`
    SELECT c.relname, t.tgname, t.tgenabled::text AS enabled
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE NOT t.tgisinternal AND t.tgname IN (${Prisma.join(names)})`;
  return new Set(rows.filter((r) => r.enabled === 'O').map((r) => `${r.relname}.${r.tgname}`));
}

function toCreate(r: HistoryRow): Prisma.HistoryCreateManyInput {
  return {
    tableName: r.tableName,
    entityId: r.entityId,
    action: r.action,
    data: r.data as Prisma.InputJsonValue,
    ...(r.changed ? { changed: r.changed } : {}),
    actorId: r.actorId,
    createdAt: r.createdAt,
  };
}

export async function importHistory(
  db: PrismaClient,
  src: ItcrmSource,
  plan: ImportPlan,
  opts: HistoryOptions,
): Promise<HistoryResult> {
  const fail = (e: unknown) => new ImportFailedError('History', e, opts.done);
  const planned = planHistory(src, await historyIds(db, src, plan));
  const there = await existingMarkers(db);
  // Chronological, as planned: the ids follow it, so the door shows the entries in order.
  const rows = planned.rows.filter((r) => !there.has(r.marker));
  const byTable = { lit_record: 0, lit_project_record: 0, lit_project: 0 };
  for (const r of rows) byTable[r.tableName]++;

  const ops: Op[] = [];
  if (rows.length) {
    for (const [table, trigger] of TRIGGERS)
      ops.push(db.$executeRawUnsafe(`ALTER TABLE ${table} DISABLE TRIGGER ${trigger}`));
    for (let i = 0; i < rows.length; i += CHUNK)
      ops.push(db.history.createMany({ data: rows.slice(i, i + CHUNK).map(toCreate) }));
    for (const [table, trigger] of TRIGGERS)
      ops.push(db.$executeRawUnsafe(`ALTER TABLE ${table} ENABLE TRIGGER ${trigger}`));
  }
  opts.onBatch?.(ops);
  if (ops.length) {
    try {
      await db.$transaction(ops);
    } catch (e) {
      // The transaction rolled back, the triggers with it; the check below proves it.
      await assertEnabled(db, fail);
      throw fail(e);
    }
  }
  await assertEnabled(db, fail);
  return {
    created: rows.length,
    alreadyThere: planned.rows.length - rows.length,
    byTable,
    plan: planned,
  };
}

async function assertEnabled(db: PrismaClient, fail: (e: unknown) => ImportFailedError) {
  const on = await enabledTriggers(db);
  const missing = TRIGGERS.map(([table, trigger]) => `${table}.${trigger}`).filter(
    (n) => !on.has(n),
  );
  if (missing.length)
    throw fail(new Error(`capture trigger not enabled after the import: ${missing.join(', ')}`));
}
