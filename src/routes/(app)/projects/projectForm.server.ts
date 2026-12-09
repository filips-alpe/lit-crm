import { fail } from '@sveltejs/kit';
import type { User } from '../../../../generated/prisma/client';
import { parseProjectForm, type ProjectFormValues } from '$lib/schemas/projects';
import {
  createProject,
  DuplicateProjectCodeError,
  ProjectHasRecordsError,
  ProjectNotInactiveError,
  updateProject,
  type ProjectInput,
} from '$lib/server/repos/projects';
import { resolveUserOptions, searchUserOptions } from '$lib/server/repos/users';
import type { UserOption } from '$lib/forms/recordOptions';
import { ForbiddenError } from '$lib/server/db/errors';
import * as m from '$lib/paraglide/messages.js';

/** Users the assignee (and, for admins, creator) select offers: the active ones plus whoever the
 *  project already names, so a current value always has a label. */
export async function projectUserChoices(ids: (string | null)[]): Promise<UserOption[]> {
  const active = await searchUserOptions({ limit: 500 });
  const known = new Set(active.map((u) => u.id));
  const missing = ids.filter((id): id is string => !!id && !known.has(id));
  const extra = await resolveUserOptions(missing);
  return [...active, ...extra];
}

/** A refused project write as the page shows it: 403 for RLS, 404/409 for the purge rules.
 *  Anything else is a real error and is rethrown. */
export function projectWriteFailure(e: unknown, values?: ProjectFormValues) {
  if (e instanceof DuplicateProjectCodeError) {
    return fail(400, { values, errors: { code: m.neat_awful_kitten_expand({ code: e.code }) } });
  }
  if (e instanceof ForbiddenError) return fail(403, { values, error: m.dizzy_swift_hound_hush() });
  if (e instanceof ProjectNotInactiveError) {
    return fail(409, { values, error: m.bright_acidic_cobra_arrive() });
  }
  if (e instanceof ProjectHasRecordsError) {
    return fail(409, { values, error: m.formal_curly_insect_blink({ count: e.count }) });
  }
  throw e;
}

/**
 * Validate and save a project form. `id` null creates. Only an admin's `creatorId` is passed
 * on (the database refuses anyone else's anyway); an admin creating with no creator chosen
 * becomes the creator.
 */
export async function saveProjectForm(request: Request, user: User, id: string | null) {
  const parsed = parseProjectForm(await request.formData());
  if (!parsed.ok) return { failure: fail(400, { values: parsed.values, errors: parsed.errors }) };
  const { input, values } = parsed;
  const data: ProjectInput = {
    code: input.code,
    description: input.description,
    color: input.color,
    assigneeId: input.assigneeId,
  };
  if (user.isAdmin && (id !== null || input.creatorId !== null)) data.creatorId = input.creatorId;
  try {
    if (id === null) return { id: (await createProject(data)).id };
    await updateProject(id, data);
    return { id };
  } catch (e) {
    return { failure: projectWriteFailure(e, values) };
  }
}
