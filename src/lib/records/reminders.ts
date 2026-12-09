/** One entry of the reminders strip (LIT-28) as the page shows it: the repo's
 *  `ReminderEntry` plus the assignee's display name. */
export interface ReminderStripEntry {
  /** `null` is the "All" entry. */
  assigneeId: string | null;
  /** The assignee's name; `null` for "All" or a user the reader cannot resolve. */
  name: string | null;
  /** The earliest pending `start` the entry stands for. */
  start: Date | string;
  count: number;
}

/**
 * The list query a strip entry selects: `scheduled=1` plus the entry's assignee ("All" drops
 * the assignee filter), back on the first page. Every other filter in `search` is kept.
 */
export function reminderSearch(search: URLSearchParams, assigneeId: string | null): string {
  const params = new URLSearchParams(search);
  params.set('scheduled', '1');
  if (assigneeId) params.set('assignee', assigneeId);
  else params.delete('assignee');
  params.delete('page');
  return `?${params.toString()}`;
}

/** Whether the list in `search` is the one a strip entry selects. */
export function isReminderSelected(search: URLSearchParams, assigneeId: string | null): boolean {
  return search.get('scheduled') === '1' && (search.get('assignee') || null) === assigneeId;
}
