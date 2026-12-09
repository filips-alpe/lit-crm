import type { PageServerLoad } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import { listRecords, listRecordTotals } from '$lib/server/repos/records';
import { getTypeById, listTypes } from '$lib/server/repos/types';
import { resolveUserOptions, searchUserOptions } from '$lib/server/repos/users';
import { listProjectOptions } from '$lib/server/repos/projects';
import { HANDED_TO_PARAM } from '$lib/records/handOff';
import {
  listRecordsOptions,
  parseRecordListQuery,
  projectRecordRows,
} from '$lib/records/listQuery';

/** Most users offered by the creator/assignee filter selects. */
const FILTER_USER_LIMIT = 500;

export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const { url } = event;
  const query = parseRecordListQuery(url);
  const { includeDeleted, sort, sortBy, correspondent } = query;
  // The type tab: exactly one type filter names a tab (several come from the filter panel).
  const typeId = query.typeIds.length === 1 ? query.typeIds[0] : null;
  const rawView = url.searchParams.get('view');
  const view = rawView === 'grid' || rawView === 'table' ? rawView : 'list';

  // Set by a save that handed a record to another owner (LIT-25): name them in a notice.
  const handedToId = url.searchParams.get(HANDED_TO_PARAM);

  // People named by the creator/assignee filters stay selectable even if inactive.
  const filterUserIds = [query.creatorId, query.assigneeId].filter((id): id is string => !!id);

  const [typeRow, allTypes, handedToUsers, projectOptions, activeUsers, filterUsers] =
    await Promise.all([
      typeId ? getTypeById(typeId) : Promise.resolve(null),
      listTypes(),
      handedToId ? resolveUserOptions([handedToId]) : Promise.resolve([]),
      listProjectOptions(),
      searchUserOptions({ limit: FILTER_USER_LIMIT }),
      resolveUserOptions(filterUserIds),
    ]);
  const userOptions = [
    ...activeUsers,
    ...filterUsers.filter((u) => !activeUsers.some((a) => a.id === u.id)),
  ];
  const handedTo = handedToId ? { name: handedToUsers[0]?.name ?? null } : null;

  // An unknown single type id shows every type, as before; several ids filter as given.
  const typeIds = typeId ? (typeRow ? [typeRow.id] : []) : query.typeIds;
  const options = listRecordsOptions(query, typeIds);
  // Totals cover every matching record (all pages), from the list's own WHERE (LIT-22).
  const [result, totals] = await Promise.all([listRecords(options), listRecordTotals(options)]);

  const rows = projectRecordRows(result.rows);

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
  };
};
