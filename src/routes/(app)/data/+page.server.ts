import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import {
  deactivateRecord,
  listRecords,
  listRecordTotals,
  restoreRecord,
} from '$lib/server/repos/records';
import { ForbiddenError } from '$lib/server/db/errors';
import { RecordConflictError, recordVersion } from '$lib/recordMerge';
import { listTypes } from '$lib/server/repos/types';
import { resolveListTypes } from '$lib/server/recordListTypes';
import { resolveUserOptions, searchUserOptions } from '$lib/server/repos/users';
import { listProjectOptions } from '$lib/server/repos/projects';
import { HANDED_TO_PARAM } from '$lib/records/handOff';
import { savedFilterQuery } from '$lib/records/savedFilters';
import { loadReminderStrip } from '$lib/server/reminders';
import {
  BULK_MAX,
  BulkInputError,
  FIELD_EDIT_MODES,
  bulkDeactivate,
  bulkEditField,
  bulkProject,
  bulkRestore,
  duplicateRecords,
  type BulkResult,
  type DuplicateResult,
  type FieldEditInput,
  type FieldEditMode,
} from '$lib/server/repos/records.bulk';
import { layoutSchema } from '$lib/schemas/types';
import { createSavedFilter } from '$lib/server/repos/savedFilters';
import { field, readableSavedFilters, savedFilterFailure } from '../filters/savedFilterForm.server';
import {
  listRecordsOptions,
  parseRecordListQuery,
  projectRecordRows,
} from '$lib/records/listQuery';
import { withPrimaryImages } from '$lib/server/files/primary';

/** Most users offered by the creator/assignee filter selects. */
const FILTER_USER_LIMIT = 500;

export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const { url } = event;
  const query = parseRecordListQuery(url);
  const { includeDeleted, sort, sortBy, correspondent } = query;
  const rawView = url.searchParams.get('view');
  const view = rawView === 'grid' || rawView === 'table' ? rawView : 'list';

  // Set by a save that handed a record to another owner (LIT-25): name them in a notice.
  const handedToId = url.searchParams.get(HANDED_TO_PARAM);

  // People named by the creator/assignee filters stay selectable even if inactive.
  const filterUserIds = [query.creatorId, query.assigneeId].filter((id): id is string => !!id);

  const [
    { typeRow, typeIds },
    allTypes,
    handedToUsers,
    projectOptions,
    activeUsers,
    filterUsers,
    saved,
    reminders,
  ] = await Promise.all([
    resolveListTypes(query),
    listTypes(),
    handedToId ? resolveUserOptions([handedToId]) : Promise.resolve([]),
    listProjectOptions(),
    searchUserOptions({ limit: FILTER_USER_LIMIT }),
    resolveUserOptions(filterUserIds),
    readableSavedFilters(),
    loadReminderStrip(),
  ]);
  const userOptions = [
    ...activeUsers,
    ...filterUsers.filter((u) => !activeUsers.some((a) => a.id === u.id)),
  ];
  const handedTo = handedToId ? { name: handedToUsers[0]?.name ?? null } : null;

  const options = listRecordsOptions(query, typeIds);
  // Totals cover every matching record (all pages), from the list's own WHERE (LIT-22).
  const [result, totals] = await Promise.all([listRecords(options), listRecordTotals(options)]);

  const rows = await withPrimaryImages(projectRecordRows(result.rows));

  const typeFilter = typeRow
    ? { id: typeRow.id, code: typeRow.code, color: typeRow.color, iconSeed: typeRow.iconSeed }
    : null;

  const typeOptions = allTypes.map((t) => ({
    id: t.id,
    code: t.code,
    description: t.description,
    color: t.color,
    iconSeed: t.iconSeed,
    status: t.status,
  }));

  return {
    ...result,
    rows,
    totals,
    includeDeleted,
    view,
    sort,
    sortBy,
    typeFilter,
    typeOptions,
    correspondentFilter: correspondent,
    projectOptions,
    userOptions,
    // The parsed URL state, echoed back so infinite scroll asks for the same list.
    query: { ...query, typeIds },
    handedTo,
    // LIT-21: the picker links to each saved query; the current one is what "save" stores.
    savedFilters: saved.map((f) => ({ id: f.id, name: f.name, query: f.query })),
    currentQuery: savedFilterQuery(url.searchParams),
    reminders,
    bulk: {
      // Text fields of the one type shown (a mixed list cannot be edited in bulk).
      fields: bulkFieldsOf(typeRow?.layout),
      includeDeleted,
      projects: projectOptions.map((p) => ({ id: p.id, code: p.code })),
    },
  };
};

function bulkFieldsOf(raw: unknown): { id: string; label: string }[] {
  const parsed = layoutSchema.safeParse(raw);
  if (!parsed.success) return [];
  return parsed.data.fields
    .filter((f) => f.kind === 'text' || f.kind === 'markdown')
    .map((f) => ({ id: f.id, label: f.label }));
}

export const actions: Actions = {
  /** Save the posted /data query under a name (LIT-21). The page URL stays as it was. */
  saveFilter: async (event) => {
    requireUser(event);
    const form = await event.request.formData();
    const name = field(form, 'name');
    try {
      const created = await createSavedFilter({ name, query: field(form, 'query') });
      return { savedFilter: { id: created.id, name: created.name } };
    } catch (e) {
      return savedFilterFailure(e, { name });
    }
  },

  /** Soft-delete a list row (LIT-23): guarded by the version the list showed. No redirect, so
   *  the page keeps its URL (filters, page, sort). */
  deactivate: (event) => rowStatusChange(event, 'INACTIVE'),

  /** Undo a row's deactivation from the "show deleted" list (same checks). */
  restore: (event) => rowStatusChange(event, 'ACTIVE'),

  /** Bulk actions (LIT-26): each applies per record through the repo and answers `{ ok, failed }`. */
  bulkField: (event) =>
    bulk(event, 'field', (form, ids) => {
      const mode = field(form, 'mode');
      if (!(FIELD_EDIT_MODES as readonly string[]).includes(mode))
        throw new BulkInputError('invalidValue');
      const value = field(form, 'value');
      const edit: FieldEditInput =
        mode === 'replace'
          ? { mode: 'replace', find: field(form, 'find'), value }
          : { mode: mode as Exclude<FieldEditMode, 'replace'>, value };
      return bulkEditField(ids, field(form, 'fieldId'), edit);
    }),
  bulkProject: (event) =>
    bulk(event, 'project', (form, ids) => {
      const action = field(form, 'action');
      if (action !== 'add' && action !== 'remove') throw new BulkInputError('invalidValue');
      return bulkProject(ids, field(form, 'projectId'), action);
    }),
  bulkDeactivate: (event) => bulk(event, 'deactivate', (_form, ids) => bulkDeactivate(ids)),
  bulkRestore: (event) => bulk(event, 'restore', (_form, ids) => bulkRestore(ids)),
  bulkDuplicate: (event) => bulk(event, 'duplicate', (_form, ids) => duplicateRecords(ids)),
};

type BulkOp = 'field' | 'project' | 'deactivate' | 'restore' | 'duplicate';

async function bulk(
  event: RequestEvent,
  op: BulkOp,
  run: (form: FormData, ids: string[]) => Promise<BulkResult | DuplicateResult>,
) {
  requireUser(event);
  const form = await event.request.formData();
  let ids: unknown;
  try {
    ids = JSON.parse(field(form, 'ids'));
  } catch {
    ids = null;
  }
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((i) => typeof i === 'string'))
    return fail(400, { bulk: { op, error: 'empty' as const } });
  try {
    const result = await run(form, (ids as string[]).slice(0, BULK_MAX));
    return {
      bulk: {
        op,
        ok: result.ok,
        failed: result.failed,
        created: 'created' in result ? result.created : [],
      },
    };
  } catch (e) {
    if (e instanceof BulkInputError) return fail(400, { bulk: { op, error: e.code } });
    throw e;
  }
}

async function rowStatusChange(event: RequestEvent, status: 'ACTIVE' | 'INACTIVE') {
  requireUser(event);
  const form = await event.request.formData();
  const id = field(form, 'id');
  const expectedVersion = field(form, 'version');
  if (!id || !expectedVersion) return fail(400, { rowStatus: { id, error: 'invalid' as const } });
  try {
    const change = status === 'INACTIVE' ? deactivateRecord : restoreRecord;
    const updated = await change(id, { expectedVersion });
    return {
      rowStatus: { id, status: updated.status, version: recordVersion(updated.updatedAt) },
    };
  } catch (e) {
    if (e instanceof RecordConflictError)
      return fail(409, { rowStatus: { id, error: 'conflict' as const } });
    if (e instanceof ForbiddenError)
      return fail(403, { rowStatus: { id, error: 'forbidden' as const } });
    throw e;
  }
}
