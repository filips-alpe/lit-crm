import { getTypeById } from '$lib/server/repos/types';
import type { RecordListQuery } from '$lib/records/listQuery';

/** The type filter the record list applies, shared by `/data` and its `/data/records`
 *  scroll endpoint so later pages never drift from the first: exactly one type id names
 *  a tab (`typeRow`), and an unknown one shows every type; several ids (from the filter
 *  panel) filter as given. */
export async function resolveListTypes(query: Pick<RecordListQuery, 'typeIds'>) {
  const typeId = query.typeIds.length === 1 ? query.typeIds[0] : null;
  const typeRow = typeId ? await getTypeById(typeId) : null;
  const typeIds = typeId ? (typeRow ? [typeRow.id] : []) : query.typeIds;
  return { typeRow, typeIds };
}
