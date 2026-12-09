import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { requireAdmin } from '$lib/server/auth/requireUser';
import {
  DuplicateUsernameError,
  LastAdminError,
  NotFoundError,
  createUser,
  listAdminUsers,
  updateUser,
} from '$lib/server/repos/admin';
import { ForbiddenError } from '$lib/server/db/errors';
import { userFieldErrors } from '$lib/forms/userErrors';
import { readAdminUserForm } from '$lib/schemas/adminUser';
import * as m from '$lib/paraglide/messages.js';

export const load: PageServerLoad = async (event) => {
  requireAdmin(event, m.this_quaint_loris_cure());
  return { users: await listAdminUsers() };
};

/** The form's raw values, so a refused form is shown again as the admin typed it. */
function rawValues(data: FormData) {
  return {
    username: String(data.get('username') ?? ''),
    name: String(data.get('name') ?? ''),
    phone: String(data.get('phone') ?? ''),
    color: String(data.get('color') ?? ''),
    isAdmin: data.get('isAdmin') === 'on',
    status: data.get('status') === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
  };
}

/** `id` is the edited user, or 'new' for the create form; the page matches it to the form. */
async function saveUser(event: RequestEvent, mode: 'create' | 'update') {
  requireAdmin(event, m.this_quaint_loris_cure());
  const data = await event.request.formData();
  const id = mode === 'create' ? 'new' : String(data.get('id') ?? '');
  const values = rawValues(data);
  const parsed = readAdminUserForm(data);
  if (!parsed.ok) return fail(400, { id, values, errors: userFieldErrors(parsed.errors) });
  try {
    if (mode === 'create') await createUser(parsed.data);
    else await updateUser(id, parsed.data);
  } catch (e) {
    if (e instanceof DuplicateUsernameError)
      return fail(409, { id, values, errors: userFieldErrors({ username: 'taken' }) });
    if (e instanceof LastAdminError)
      return fail(409, { id, values, error: m.less_ideal_barbel_dash() });
    if (e instanceof NotFoundError) return fail(404, { id, error: m.slimy_sad_scallop_hush() });
    if (e instanceof ForbiddenError)
      return fail(403, { id, values, error: m.this_quaint_loris_cure() });
    throw e;
  }
  return { ok: true, id, created: mode === 'create' };
}

export const actions: Actions = {
  create: (event) => saveUser(event, 'create'),
  save: (event) => saveUser(event, 'update'),
};
