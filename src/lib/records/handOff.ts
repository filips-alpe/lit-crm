/**
 * After a save hands a record to another owner (LIT-25), the writer can no longer read it, so
 * the save redirects to the record list with this query parameter naming the new owner; the
 * list shows a "handed to <name>" notice.
 */
export const HANDED_TO_PARAM = 'handedTo';

/** Where a save that handed the record off sends the writer. */
export function handedOffLocation(ownerId: string): string {
  return `/data?${HANDED_TO_PARAM}=${encodeURIComponent(ownerId)}`;
}
