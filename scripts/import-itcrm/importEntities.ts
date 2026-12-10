/**
 * The real entity import (LIT-35 step 19), on the owner connection from `target.ts`: users,
 * types, projects (Orders), records (Data, templates included) and saved filters, one
 * `$transaction([...])` per table so a failing table rolls back alone and earlier tables stay.
 * Idempotent on natural keys (lower-case username, type code, project code) and on the
 * `itcrm:<Table>:<id>` reference the records carry: a second run creates nothing.
 *
 * Owner-connection writes are not captured in history (no `app.user_id`); history is step 20.
 */
import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import {
  colorOr,
  dateOrNull,
  DEFAULT_COLOR,
  filterQuery,
  filterSpec,
  IMPORTED_TYPE_COLOR,
  ITCRM_LAYOUT,
  recordColumns,
  templateLabel,
  templateSnapshot,
  textOrNull,
} from './mapping';
import { itcrmRef, plainStatus, userStatus, type ImportPlan } from './plan';
import type { ItcrmSource } from './source';

export class ImportRefusedError extends Error {}

/** A table's batch failed and rolled back; the tables before it are already committed. */
export class ImportFailedError extends Error {
  constructor(
    readonly table: string,
    cause: unknown,
    readonly done: TableResult[],
  ) {
    super(
      `${table} failed and was rolled back: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}

export interface TableResult {
  table: 'Users' | 'Types' | 'Orders' | 'Data' | 'Filters';
  created: number;
  updated: number;
  skipped: number;
}

export type Op = Prisma.PrismaPromise<unknown>;

export interface ImportOptions {
  /** Login that must end up an admin (required). */
  admin: string;
  /** Test hook: called with each table's ops before they run; may append to them. */
  onBatch?: (table: TableResult['table'], ops: Op[]) => void;
}

/** The layout as Prisma's JSON input. */
const LAYOUT_JSON: Prisma.InputJsonValue = {
  fields: ITCRM_LAYOUT.fields.map((f) => ({ ...f })),
  projects: ITCRM_LAYOUT.projects,
};

/** Existing records carrying an `itcrm:<table>:` reference: reference -> record id. */
export async function existingRefs(db: PrismaClient, table: string): Promise<Map<string, string>> {
  const like = `itcrm:${table}:%`;
  const rows = await db.$queryRaw<{ id: string; ref: string }[]>`
    SELECT id, ref FROM lit_record, unnest("references") AS ref WHERE ref LIKE ${like}`;
  return new Map(rows.map((r) => [r.ref, r.id]));
}

export async function importEntities(
  db: PrismaClient,
  src: ItcrmSource,
  plan: ImportPlan,
  opts: ImportOptions,
): Promise<TableResult[]> {
  if (plan.anomalies.some((a) => a.kind === 'no-admin'))
    throw new ImportRefusedError('refused: no admin would exist (check --admin).');
  const adminLogin = opts.admin.trim().toLowerCase();
  if (!adminLogin) throw new ImportRefusedError('refused: --admin <login> is required.');
  const results: TableResult[] = [];
  const run = async (table: TableResult['table'], ops: Op[]) => {
    opts.onBatch?.(table, ops);
    if (!ops.length) return;
    try {
      await db.$transaction(ops);
    } catch (e) {
      throw new ImportFailedError(table, e, [...results]);
    }
  };
  const result = (
    table: TableResult['table'],
    read: number,
    created: number,
    updated: number,
  ): void => {
    results.push({ table, created, updated, skipped: read - created - updated });
  };

  // The built-in system types the records below point at (idempotent).
  await db.$executeRaw`SELECT lit_seed_system_types()`;

  // ---- Users ----
  const importedUsers = [...src.users]
    .filter((u) => plan.imported.users.has(u.id))
    .sort((a, b) => a.id - b.id);
  const existingUsers = new Set(
    (
      await db.user.findMany({
        where: { username: { in: [...plan.imported.users.values(), adminLogin] } },
        select: { username: true },
      })
    ).map((u) => u.username),
  );
  const userOps: Op[] = [];
  let uCreated = 0;
  let uUpdated = 0;
  for (const u of importedUsers) {
    const username = plan.imported.users.get(u.id) as string;
    const status = userStatus(u.status) === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE';
    const fields = {
      name: u.name.trim() || u.login.trim(),
      color: colorOr(u.color, DEFAULT_COLOR),
      phone: u.phone.trim() || null,
      status,
    } as const;
    const isAdmin = username === adminLogin;
    userOps.push(
      db.user.upsert({
        where: { username },
        create: {
          username,
          ...fields,
          isAdmin,
          ...(dateOrNull(u.addDate) ? { createdAt: dateOrNull(u.addDate) as Date } : {}),
        },
        // Never demote: only --admin is touched, and only upwards.
        update: { ...fields, ...(isAdmin ? { isAdmin: true } : {}) },
      }),
    );
    if (existingUsers.has(username)) uUpdated++;
    else uCreated++;
  }
  // The admin may exist only in the target (the plan allowed that).
  if (![...plan.imported.users.values()].includes(adminLogin))
    userOps.push(db.user.update({ where: { username: adminLogin }, data: { isAdmin: true } }));
  await run('Users', userOps);
  result('Users', src.users.length, uCreated, uUpdated);

  const litUsers = new Map<string, string>();
  for (const u of await db.user.findMany({ select: { id: true, username: true } }))
    litUsers.set(u.username, u.id);
  const userId = new Map<number, string>();
  for (const [itcrmId, username] of plan.imported.users) {
    const id = litUsers.get(username);
    if (id) userId.set(itcrmId, id);
  }
  const adminId = litUsers.get(adminLogin);
  if (!adminId) throw new ImportRefusedError(`refused: admin "${adminLogin}" does not exist.`);
  const lit = (itcrmId: number): string | null => (itcrmId ? (userId.get(itcrmId) ?? null) : null);

  // ---- Types ----
  const typeCodes = new Map<number, string>();
  for (const t of src.types) if (plan.imported.types.has(t.id)) typeCodes.set(t.id, t.code.trim());
  const existingTypes = new Set(
    (
      await db.type.findMany({
        where: { code: { in: [...typeCodes.values()] } },
        select: { code: true },
      })
    ).map((t) => t.code),
  );
  const typeOps: Op[] = [];
  let tCreated = 0;
  let tUpdated = 0;
  for (const t of src.types) {
    const code = typeCodes.get(t.id);
    if (code === undefined) continue;
    const fields = {
      description: textOrNull(t.description),
      status: plainStatus(t.status) === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
    } as const;
    typeOps.push(
      db.type.upsert({
        where: { code },
        create: {
          code,
          ...fields,
          layout: LAYOUT_JSON,
          color: IMPORTED_TYPE_COLOR,
          ...(dateOrNull(t.addDate) ? { createdAt: dateOrNull(t.addDate) as Date } : {}),
        },
        update: fields,
      }),
    );
    // A layout the owner has reshaped is never overwritten; only a missing one is filled.
    typeOps.push(
      db.type.updateMany({
        where: { code, layout: { equals: Prisma.DbNull } },
        data: { layout: LAYOUT_JSON },
      }),
    );
    if (existingTypes.has(code)) tUpdated++;
    else tCreated++;
  }
  await run('Types', typeOps);
  result('Types', src.types.length, tCreated, tUpdated);
  const litTypes = new Map<string, string>();
  for (const t of await db.type.findMany({ select: { id: true, code: true } }))
    litTypes.set(t.code, t.id);
  const typeId = new Map<number, string>();
  for (const [itcrmId, code] of typeCodes) {
    const id = litTypes.get(code);
    if (id) typeId.set(itcrmId, id);
  }

  // ---- Orders -> projects ----
  const orderCodes = new Map<number, string>();
  for (const o of src.orders)
    if (plan.imported.orders.has(o.id)) orderCodes.set(o.id, o.code.trim());
  const existingProjects = new Set(
    (
      await db.project.findMany({
        where: { code: { in: [...orderCodes.values()] } },
        select: { code: true },
      })
    ).map((p) => p.code),
  );
  const projectOps: Op[] = [];
  let pCreated = 0;
  let pUpdated = 0;
  for (const o of src.orders) {
    const code = orderCodes.get(o.id);
    if (code === undefined) continue;
    const fields = {
      description: textOrNull(o.description),
      color: colorOr(o.color, DEFAULT_COLOR),
      status: plainStatus(o.status) === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      creatorId: lit(o.userId),
    } as const;
    projectOps.push(
      db.project.upsert({
        where: { code },
        create: {
          code,
          ...fields,
          ...(dateOrNull(o.addDate) ? { createdAt: dateOrNull(o.addDate) as Date } : {}),
        },
        update: fields,
      }),
    );
    if (existingProjects.has(code)) pUpdated++;
    else pCreated++;
  }
  await run('Orders', projectOps);
  result('Orders', src.orders.length, pCreated, pUpdated);
  const litProjects = new Map<string, string>();
  for (const p of await db.project.findMany({ select: { id: true, code: true } }))
    litProjects.set(p.code, p.id);
  const projectId = new Map<number, string>();
  for (const [itcrmId, code] of orderCodes) {
    const id = litProjects.get(code);
    if (id) projectId.set(itcrmId, id);
  }

  // ---- Data -> records (and templates) ----
  const templateTypeId = litTypes.get('record-template');
  const filterTypeId = litTypes.get('saved-filter');
  if (!templateTypeId || !filterTypeId)
    throw new ImportRefusedError('refused: the built-in system types are missing.');
  const dataRefs = await existingRefs(db, 'Data');
  const recordOps: Op[] = [];
  let rCreated = 0;
  let rUpdated = 0;
  for (const d of [...src.data].sort((a, b) => a.id - b.id)) {
    const status = plan.imported.data.get(d.id);
    if (status === undefined) continue;
    const ref = itcrmRef('Data', d.id);
    const existingId = dataRefs.get(ref);
    const { createdAt, ...cols } = recordColumns(d);
    const type = typeId.get(d.typeId) as string;
    const project = d.orderId ? (projectId.get(d.orderId) ?? null) : null;
    const creatorId = lit(d.userId);
    if (status === 'TEMPLATE') {
      const snapshot = templateSnapshot(
        type,
        { ...cols, createdAt },
        lit(d.remindTo),
        project ? [project] : [],
      );
      const fields = {
        title: templateLabel(d),
        text: JSON.stringify(snapshot),
        sum: cols.sum,
        hours: cols.hours,
        total: cols.total,
        status: 'ACTIVE' as const,
        creatorId,
        ownerId: null,
        typeId: templateTypeId,
        references: [ref],
      };
      recordOps.push(
        existingId
          ? db.record.update({ where: { id: existingId }, data: fields })
          : db.record.create({ data: { ...fields, ...(createdAt ? { createdAt } : {}) } }),
      );
    } else {
      const fields = {
        ...cols,
        status: status === 'ACTIVE' ? ('ACTIVE' as const) : ('INACTIVE' as const),
        typeId: type,
        creatorId,
        assigneeId: lit(d.remindTo),
        ownerId: lit(d.personId),
        references: [ref],
      };
      if (existingId) {
        recordOps.push(db.record.update({ where: { id: existingId }, data: fields }));
        recordOps.push(
          db.projectRecord.deleteMany({
            where: { recordId: existingId, ...(project ? { projectId: { not: project } } : {}) },
          }),
        );
        if (project)
          recordOps.push(
            db.projectRecord.upsert({
              where: { projectId_recordId: { projectId: project, recordId: existingId } },
              create: { projectId: project, recordId: existingId },
              update: {},
            }),
          );
      } else {
        recordOps.push(
          db.record.create({
            data: {
              ...fields,
              ...(createdAt ? { createdAt } : {}),
              ...(project ? { projects: { create: { projectId: project } } } : {}),
            },
          }),
        );
      }
    }
    if (existingId) rUpdated++;
    else rCreated++;
  }
  await run('Data', recordOps);
  result('Data', src.data.length, rCreated, rUpdated);

  // ---- Filters -> saved-filter records, owned by the admin ----
  const filterRefs = await existingRefs(db, 'Filters');
  const filterOps: Op[] = [];
  let fCreated = 0;
  let fUpdated = 0;
  for (const f of [...src.filters].sort((a, b) => a.id - b.id)) {
    if (!plan.imported.filters.has(f.id)) continue;
    const ref = itcrmRef('Filters', f.id);
    const existingId = filterRefs.get(ref);
    const spec = filterSpec(f);
    const createdAt = dateOrNull(f.addDate);
    const fields = {
      title: spec.name,
      text: filterQuery(spec, { types: typeId, projects: projectId, users: userId }),
      status: plainStatus(f.status) === 'ACTIVE' ? ('ACTIVE' as const) : ('INACTIVE' as const),
      creatorId: adminId,
      typeId: filterTypeId,
      references: [ref],
    };
    filterOps.push(
      existingId
        ? db.record.update({ where: { id: existingId }, data: fields })
        : db.record.create({ data: { ...fields, ...(createdAt ? { createdAt } : {}) } }),
    );
    if (existingId) fUpdated++;
    else fCreated++;
  }
  await run('Filters', filterOps);
  result('Filters', src.filters.length, fCreated, fUpdated);

  return results;
}
