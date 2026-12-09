import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import {
  deleteSavedFilter,
  restoreSavedFilter,
  updateSavedFilter,
} from '$lib/server/repos/savedFilters';
import {
  field,
  readableSavedFilters,
  savedFilterFailure,
  summarisedSavedFilters,
} from './savedFilterForm.server';

export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const includeDeleted = event.url.searchParams.get('deleted') === '1';
  const filters = await readableSavedFilters({ includeDeleted });
  return { rows: await summarisedSavedFilters(filters), includeDeleted };
};

/** A version-guarded write on one saved filter from a list row; the list reloads after. */
async function write(
  event: RequestEvent,
  run: (id: string, form: FormData, expectedVersion: string | undefined) => Promise<unknown>,
) {
  requireUser(event);
  const form = await event.request.formData();
  const id = field(form, 'id');
  const name = field(form, 'name');
  const expectedVersion = field(form, 'version') || undefined;
  try {
    await run(id, form, expectedVersion);
  } catch (e) {
    return savedFilterFailure(e, { id, name });
  }
  return { changed: id };
}

export const actions: Actions = {
  rename: (event) =>
    write(event, (id, form, expectedVersion) =>
      updateSavedFilter(id, { name: field(form, 'name') }, { expectedVersion }),
    ),
  delete: (event) =>
    write(event, (id, _form, expectedVersion) => deleteSavedFilter(id, { expectedVersion })),
  restore: (event) =>
    write(event, (id, _form, expectedVersion) => restoreSavedFilter(id, { expectedVersion })),
};
