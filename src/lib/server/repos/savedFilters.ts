import { prisma } from '$lib/prisma';
import { contextUserId } from '$lib/server/db/context';
import { recordVersion } from '$lib/recordMerge';
import {
  SAVED_FILTER_TYPE_CODE,
  savedFilterName,
  savedFilterQuery,
  savedFilterRefs,
  type SavedFilterLabels,
  type SavedFilterRefs,
} from '$lib/records/savedFilters';
import { createRecord, deactivateRecord, restoreRecord, updateRecord } from './records';

// Saved filters (LIT-21) are ordinary records of the built-in, system `saved-filter` type:
// name in `title`, the serialised /data query in `text`. No table, no policy of their own:
// a saved filter is private to its creator, shared through a normal grant (e.g. a group's
// READ grant on the record), seen by admins, and an owned one (LIT-25) by its owner alone.

/** The built-in type is missing (its migration did not run, or it was removed). */
export class SavedFilterTypeMissingError extends Error {
  constructor() {
    super(`The built-in "${SAVED_FILTER_TYPE_CODE}" type is missing`);
    this.name = 'SavedFilterTypeMissingError';
  }
}

/** The name is empty, blank or too long (see {@link savedFilterName}). */
export class SavedFilterNameError extends Error {
  constructor() {
    super('Invalid saved filter name');
    this.name = 'SavedFilterNameError';
  }
}

/** No saved filter with that id is visible to the acting user. */
export class SavedFilterNotFoundError extends Error {
  constructor(readonly id: string) {
    super(`Saved filter ${id} not found`);
    this.name = 'SavedFilterNotFoundError';
  }
}

export interface SavedFilter {
  id: string;
  name: string;
  /** The /data URL params (no leading `?`, no page). */
  query: string;
  status: 'ACTIVE' | 'INACTIVE';
  creatorId: string | null;
  updatedAt: Date;
  /** For the version guard of rename / delete / restore. */
  version: string;
}

const select = {
  id: true,
  title: true,
  text: true,
  status: true,
  creatorId: true,
  updatedAt: true,
} as const;

type Row = {
  id: string;
  title: string | null;
  text: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  creatorId: string | null;
  updatedAt: Date;
};

function toSavedFilter(row: Row): SavedFilter {
  return {
    id: row.id,
    name: row.title ?? '',
    query: row.text ?? '',
    status: row.status,
    creatorId: row.creatorId,
    updatedAt: row.updatedAt,
    version: recordVersion(row.updatedAt),
  };
}

/** Id of the built-in saved-filter type. Only a `system` type counts, so a user type that
 *  happens to use the code never receives saved filters. */
export async function savedFilterTypeId(): Promise<string> {
  const type = await prisma.type.findUnique({
    where: { code: SAVED_FILTER_TYPE_CODE },
    select: { id: true, system: true },
  });
  if (!type?.system) throw new SavedFilterTypeMissingError();
  return type.id;
}

function validName(raw: string): string {
  const name = savedFilterName(raw);
  if (name === null) throw new SavedFilterNameError();
  return name;
}

/** The saved filters the acting user may read, by name. Deleted ones only when asked. */
export async function listSavedFilters(
  options: { includeDeleted?: boolean } = {},
): Promise<SavedFilter[]> {
  const typeId = await savedFilterTypeId();
  const rows = await prisma.record.findMany({
    where: { typeId, ...(options.includeDeleted ? {} : { status: 'ACTIVE' as const }) },
    orderBy: [{ title: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select,
  });
  return rows.map(toSavedFilter);
}

/** One saved filter, or null when it does not exist, is unreadable or is not a saved filter. */
export async function getSavedFilter(id: string): Promise<SavedFilter | null> {
  const typeId = await savedFilterTypeId();
  const row = await prisma.record.findFirst({ where: { id, typeId }, select });
  return row ? toSavedFilter(row) : null;
}

async function requireSavedFilter(id: string): Promise<void> {
  if (!(await getSavedFilter(id))) throw new SavedFilterNotFoundError(id);
}

/** Save `query` (the /data URL params) under `name`, created by the acting user. */
export async function createSavedFilter(input: {
  name: string;
  query: string | URLSearchParams;
}): Promise<SavedFilter> {
  const name = validName(input.name);
  const typeId = await savedFilterTypeId();
  const created = await createRecord({
    typeId,
    title: name,
    text: savedFilterQuery(input.query),
    creatorId: contextUserId() ?? null,
  });
  return toSavedFilter(created);
}

/** Rename a saved filter and/or replace its query. Needs WRITE on the record. */
export async function updateSavedFilter(
  id: string,
  input: { name?: string; query?: string | URLSearchParams },
  options: { expectedVersion?: string } = {},
): Promise<SavedFilter> {
  await requireSavedFilter(id);
  const updated = await updateRecord(
    id,
    {
      ...(input.name !== undefined ? { title: validName(input.name) } : {}),
      ...(input.query !== undefined ? { text: savedFilterQuery(input.query) } : {}),
    },
    options,
  );
  return toSavedFilter(updated);
}

/** Soft delete (INACTIVE); {@link restoreSavedFilter} undoes it. */
export async function deleteSavedFilter(
  id: string,
  options: { expectedVersion?: string } = {},
): Promise<SavedFilter> {
  await requireSavedFilter(id);
  return toSavedFilter(await deactivateRecord(id, options));
}

export async function restoreSavedFilter(
  id: string,
  options: { expectedVersion?: string } = {},
): Promise<SavedFilter> {
  await requireSavedFilter(id);
  return toSavedFilter(await restoreRecord(id, options));
}

/** Labels for the ids a set of saved queries names, read under the acting user's visibility:
 *  a deleted or unreadable type, project or person is simply absent ('unknown' in the UI). */
export async function savedFilterLabels(queries: string[]): Promise<SavedFilterLabels> {
  const refs = queries.map(savedFilterRefs);
  const ids = (pick: (r: SavedFilterRefs) => string[]) => [...new Set(refs.flatMap(pick))];
  const [typeIds, projectIds, userIds] = [
    ids((r) => r.typeIds),
    ids((r) => r.projectIds),
    ids((r) => r.userIds),
  ];
  const [types, projects, users] = await Promise.all([
    typeIds.length
      ? prisma.type.findMany({ where: { id: { in: typeIds } }, select: { id: true, code: true } })
      : [],
    projectIds.length
      ? prisma.project.findMany({
          where: { id: { in: projectIds } },
          select: { id: true, code: true },
        })
      : [],
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, username: true },
        })
      : [],
  ]);
  return {
    types: Object.fromEntries(types.map((t) => [t.id, t.code])),
    projects: Object.fromEntries(projects.map((p) => [p.id, p.code])),
    users: Object.fromEntries(users.map((u) => [u.id, u.name || u.username])),
  };
}
