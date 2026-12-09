import { prisma } from '$lib/prisma';
import { Prisma } from '../../../../generated/prisma/client';
import type { ProjectOption } from '$lib/forms/recordOptions';
import { contextUserId } from '$lib/server/db/context';
import { asForbidden, ForbiddenError } from '$lib/server/db/errors';

/** Active projects for the universal project multiselect — id/code/color,
 *  ordered by code. */
export async function listProjectOptions(): Promise<ProjectOption[]> {
  return prisma.project.findMany({
    where: { status: 'ACTIVE' },
    orderBy: { code: 'asc' },
    select: { id: true, code: true, color: true },
  });
}

const person = {
  select: { id: true, username: true, name: true, color: true, avatarSeed: true },
} as const;

// `_count.records` runs under row-level security on lit_project_record, so it counts only the
// links the acting user may see (a record they cannot read is not counted).
const projectSelect = {
  id: true,
  createdAt: true,
  updatedAt: true,
  status: true,
  code: true,
  description: true,
  color: true,
  creatorId: true,
  assigneeId: true,
  creator: person,
  assignee: person,
  _count: { select: { records: true } },
} as const;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;

export type ProjectListItem = Omit<ProjectRow, '_count'> & {
  /** Linked records the acting user can see. */
  recordCount: number;
  /** The acting user may edit, deactivate, restore and purge it (admin, creator, assignee). */
  canWrite: boolean;
};

export type ProjectSort = 'code' | 'newest';

export interface ListProjectsOptions {
  /** Case-insensitive "contains" on code. */
  code?: string;
  /** Case-insensitive "contains" on description. */
  description?: string;
  sort?: ProjectSort;
}

/** Projects the acting user may read (row-level security decides), active first like /types,
 *  then by code or newest first. */
export async function listProjects(options: ListProjectsOptions = {}): Promise<ProjectListItem[]> {
  const code = options.code?.trim();
  const description = options.description?.trim();
  const where: Prisma.ProjectWhereInput = {
    ...(code ? { code: { contains: code, mode: 'insensitive' } } : {}),
    ...(description ? { description: { contains: description, mode: 'insensitive' } } : {}),
  };
  const orderBy: Prisma.ProjectOrderByWithRelationInput[] =
    options.sort === 'newest'
      ? [{ status: 'asc' }, { createdAt: 'desc' }, { code: 'asc' }]
      : [{ status: 'asc' }, { code: 'asc' }];
  const rows = await prisma.project.findMany({ where, orderBy, select: projectSelect });
  return withWriteAccess(rows);
}

/** One project the acting user may read, or null. */
export async function getProjectById(id: string): Promise<ProjectListItem | null> {
  const row = await prisma.project.findUnique({ where: { id }, select: projectSelect });
  return row ? (await withWriteAccess([row]))[0] : null;
}

async function withWriteAccess(rows: ProjectRow[]): Promise<ProjectListItem[]> {
  const ids = rows.map((r) => r.id);
  const writable = new Set<string>();
  if (ids.length) {
    const found = await prisma.$queryRaw<{ id: string }[]>`
      SELECT x AS id FROM lit_project_ids('write') x WHERE x = ANY(${ids}::text[])`;
    for (const r of found) writable.add(r.id);
  }
  return rows.map(({ _count, ...rest }) => ({
    ...rest,
    recordCount: _count.records,
    canWrite: writable.has(rest.id),
  }));
}

/** The code is taken by another project (including one the user cannot see). */
export class DuplicateProjectCodeError extends Error {
  constructor(readonly code: string) {
    super(`A project with code "${code}" already exists`);
    this.name = 'DuplicateProjectCodeError';
  }
}

/** Thrown by {@link purgeProject} for a project that is still ACTIVE: deactivate it first. */
export class ProjectNotInactiveError extends Error {
  constructor(readonly id: string) {
    super(`Project ${id} is active: deactivate it before purging`);
    this.name = 'ProjectNotInactiveError';
  }
}

/** Thrown by {@link purgeProject} while records are linked to the project. `count` includes
 *  links the acting user cannot see; nothing else about them is revealed. */
export class ProjectHasRecordsError extends Error {
  constructor(readonly count: number) {
    super(`Project still has ${count} linked record(s)`);
    this.name = 'ProjectHasRecordsError';
  }
}

export interface ProjectInput {
  code: string;
  description?: string | null;
  color?: string;
  assigneeId?: string | null;
  /** Admin only: a non-admin setting someone else is refused with {@link ForbiddenError}. */
  creatorId?: string | null;
}

function mapWriteError(e: unknown, code: string | undefined): never {
  if (
    code !== undefined &&
    e instanceof Prisma.PrismaClientKnownRequestError &&
    e.code === 'P2002'
  ) {
    throw new DuplicateProjectCodeError(code);
  }
  if (asForbidden(e)) throw new ForbiddenError();
  throw e;
}

/** Create a project. The creator is the acting user unless an admin names another one. */
export async function createProject(input: ProjectInput): Promise<{ id: string }> {
  const me = contextUserId() ?? null;
  const creatorId = input.creatorId === undefined ? me : input.creatorId;
  try {
    // RETURNING only the id: the insert policy already decided, and an admin creating a project
    // for someone else still reads it back.
    return await prisma.project.create({
      data: {
        code: input.code.trim(),
        description: input.description?.trim() || null,
        ...(input.color ? { color: input.color } : {}),
        assigneeId: input.assigneeId ?? null,
        creatorId,
      },
      select: { id: true },
    });
  } catch (e) {
    mapWriteError(e, input.code.trim());
  }
}

/**
 * Edit a project the acting user may write (admin, creator, assignee). Changing the creator is
 * admin-only (the guard trigger refuses anyone else). A project the user may not write, or
 * cannot see, is refused with {@link ForbiddenError}.
 *
 * Uses `updateMany` (no RETURNING): an assignee who hands the project to someone else loses
 * sight of it, and a RETURNING row would then fail the read policy.
 */
export async function updateProject(id: string, input: Partial<ProjectInput>): Promise<void> {
  const code = input.code?.trim();
  const data: Prisma.ProjectUncheckedUpdateManyInput = {
    ...(code !== undefined ? { code } : {}),
    ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
    ...(input.color !== undefined ? { color: input.color } : {}),
    ...(input.assigneeId !== undefined ? { assigneeId: input.assigneeId } : {}),
    ...(input.creatorId !== undefined ? { creatorId: input.creatorId } : {}),
  };
  await writeProject(id, data, code);
}

/** Soft delete: set the project INACTIVE (same access as an edit). */
export async function deactivateProject(id: string): Promise<void> {
  await writeProject(id, { status: 'INACTIVE' }, undefined);
}

/** Undo {@link deactivateProject}. */
export async function restoreProject(id: string): Promise<void> {
  await writeProject(id, { status: 'ACTIVE' }, undefined);
}

async function writeProject(
  id: string,
  data: Prisma.ProjectUncheckedUpdateManyInput,
  code: string | undefined,
): Promise<void> {
  let count: number;
  try {
    ({ count } = await prisma.project.updateMany({ where: { id }, data }));
  } catch (e) {
    mapWriteError(e, code);
  }
  // Not there, or filtered out by the update policy: indistinguishable on purpose.
  if (count === 0) throw new ForbiddenError();
}

/**
 * Hard-delete an INACTIVE project. Refused with {@link ProjectNotInactiveError} while it is
 * ACTIVE, and with {@link ProjectHasRecordsError} while any record is linked to it, counting
 * links the user cannot see (linked records are never cascaded away). Anyone who may not write
 * the project gets {@link ForbiddenError}.
 */
export async function purgeProject(id: string): Promise<void> {
  const linked = await linkCount(id);
  if (linked === null) throw new ForbiddenError();
  const row = await prisma.project.findUnique({ where: { id }, select: { status: true } });
  if (row?.status === 'ACTIVE') throw new ProjectNotInactiveError(id);
  if (linked > 0) throw new ProjectHasRecordsError(linked);
  let count: number;
  try {
    ({ count } = await prisma.project.deleteMany({ where: { id, status: 'INACTIVE' } }));
  } catch (e) {
    // A link added between the count and the delete: the RESTRICT foreign key refuses.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') {
      throw new ProjectHasRecordsError((await linkCount(id)) ?? 1);
    }
    if (asForbidden(e)) throw new ForbiddenError();
    throw e;
  }
  if (count === 0) {
    const now = await prisma.project.findUnique({ where: { id }, select: { status: true } });
    if (now?.status === 'ACTIVE') throw new ProjectNotInactiveError(id);
    throw new ForbiddenError();
  }
}

/** All links of a project (visible or not) for someone who may write it; null otherwise. */
async function linkCount(id: string): Promise<number | null> {
  const [r] = await prisma.$queryRaw<
    { n: number | null }[]
  >`SELECT lit_project_link_count(${id}) AS n`;
  return r?.n ?? null;
}
