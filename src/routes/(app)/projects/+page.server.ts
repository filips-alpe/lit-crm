import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  deactivateProject,
  listProjects,
  restoreProject,
  type ProjectSort,
} from '$lib/server/repos/projects';
import { requireUser } from '$lib/server/auth/requireUser';
import * as m from '$lib/paraglide/messages.js';
import { projectWriteFailure } from './projectForm.server';

export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const params = event.url.searchParams;
  const sort: ProjectSort = params.get('sort') === 'newest' ? 'newest' : 'code';
  const filter = {
    code: params.get('code') ?? '',
    description: params.get('description') ?? '',
    sort,
  };
  return { rows: await listProjects(filter), filter };
};

/** One-click status change from a list row; the list reloads with the new status. */
async function setStatus(event: RequestEvent, write: (id: string) => Promise<void>) {
  requireUser(event);
  const id = (await event.request.formData()).get('id');
  if (typeof id !== 'string' || !id) return fail(404, { error: m.inner_quick_manatee_taste() });
  try {
    await write(id);
  } catch (e) {
    return projectWriteFailure(e);
  }
  return { changed: id };
}

export const actions: Actions = {
  deactivate: (event) => setStatus(event, deactivateProject),
  restore: (event) => setStatus(event, restoreProject),
};
