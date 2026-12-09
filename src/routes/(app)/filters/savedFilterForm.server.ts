import { fail } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages.js';
import { RecordConflictError } from '$lib/recordMerge';
import { MAX_SAVED_FILTER_NAME, savedFilterCriteria } from '$lib/records/savedFilters';
import { asForbidden } from '$lib/server/db/errors';
import {
  listSavedFilters,
  savedFilterLabels,
  SavedFilterNameError,
  SavedFilterNotFoundError,
  SavedFilterTypeMissingError,
  type SavedFilter,
} from '$lib/server/repos/savedFilters';

/** A refused saved-filter write as a form failure (never a 500). Unknown errors rethrow. */
export function savedFilterFailure(e: unknown, values: { id?: string; name?: string } = {}) {
  if (e instanceof SavedFilterNameError) {
    return fail(400, {
      values,
      errors: { name: m.mellow_game_pigeon_absorb({ max: MAX_SAVED_FILTER_NAME }) },
    });
  }
  if (e instanceof SavedFilterTypeMissingError) {
    return fail(503, { values, error: m.gaudy_extra_rabbit_engage() });
  }
  if (e instanceof SavedFilterNotFoundError) {
    return fail(404, { values, error: m.drab_white_lion_care() });
  }
  if (e instanceof RecordConflictError) {
    return fail(409, { values, error: m.pink_nice_badger_grip() });
  }
  if (asForbidden(e)) return fail(403, { values, error: m.salty_honest_lemming_amaze() });
  throw e;
}

/** A string form field, or '' when absent. */
export function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === 'string' ? v : '';
}

/** The saved filters the acting user may read, or none when the built-in type is missing
 *  (the list page still works without them). */
export async function readableSavedFilters(
  options: { includeDeleted?: boolean } = {},
): Promise<SavedFilter[]> {
  try {
    return await listSavedFilters(options);
  } catch (e) {
    if (e instanceof SavedFilterTypeMissingError) return [];
    throw e;
  }
}

/** Saved filters with their readable summaries (ids resolved to labels the user may read). */
export async function summarisedSavedFilters(filters: SavedFilter[]) {
  const labels = await savedFilterLabels(filters.map((f) => f.query));
  return filters.map((f) => ({
    id: f.id,
    name: f.name,
    query: f.query,
    status: f.status,
    version: f.version,
    criteria: savedFilterCriteria(f.query, labels),
  }));
}
