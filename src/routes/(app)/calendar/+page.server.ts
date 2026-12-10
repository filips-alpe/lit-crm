import type { PageServerLoad } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import { loadReminderStrip } from '$lib/server/reminders';
import { listTypes } from '$lib/server/repos/types';
import { isSchedulable } from '$lib/records/schedule';
import type { Layout } from '$lib/schemas/types';

/** The assignee query value that means "everyone" (no `assignee` means the signed-in user). */
const ALL_ASSIGNEES = 'all';

export const load: PageServerLoad = async (event) => {
  const user = requireUser(event);
  const param = event.url.searchParams.get('assignee');
  const [strip, types] = await Promise.all([loadReminderStrip(), listTypes()]);
  return {
    userId: user.id,
    // `undefined` (serialised away) = every assignee.
    assignee: param === ALL_ASSIGNEES ? null : param || user.id,
    strip,
    // The types an empty-slot click can create: active, non-system, with a `start` field.
    schedulableTypes: types
      .filter(
        (t) =>
          t.status === 'ACTIVE' &&
          !t.system &&
          t.layout &&
          isSchedulable(t.layout as unknown as Layout),
      )
      .map((t) => ({ id: t.id, code: t.code, description: t.description, color: t.color })),
  };
};
