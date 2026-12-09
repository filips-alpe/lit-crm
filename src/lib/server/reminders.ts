import { listReminders } from '$lib/server/repos/records';
import { resolveUserOptions } from '$lib/server/repos/users';
import type { ReminderStripEntry } from '$lib/records/reminders';

/** The reminders strip (LIT-28) for the signed-in user: {@link listReminders} under the
 *  session's RLS, with each assignee's name. */
export async function loadReminderStrip(): Promise<ReminderStripEntry[]> {
  const entries = await listReminders();
  const ids = entries.map((e) => e.assigneeId).filter((id): id is string => id !== null);
  const users = await resolveUserOptions(ids);
  const names = new Map(users.map((u) => [u.id, u.name]));
  return entries.map((e) => ({
    assigneeId: e.assigneeId,
    name: e.assigneeId ? (names.get(e.assigneeId) ?? null) : null,
    start: e.start,
    count: e.count,
  }));
}
