import { fail } from '@sveltejs/kit';
import { superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import type { Actions, PageServerLoad } from './$types';
import { userSettingsSchema } from '$lib/schemas/userSettings';
import { readOwnProfileForm } from '$lib/schemas/adminUser';
import { userFieldErrors } from '$lib/forms/userErrors';
import { requireUser } from '$lib/server/auth/requireUser';
import { updateOwnProfile } from '$lib/server/repos/users';
import { ForbiddenError } from '$lib/server/db/errors';
import * as m from '$lib/paraglide/messages.js';

export const load: PageServerLoad = async (event) => {
  const sessionUser = requireUser(event);

  const form = await superValidate(
    { color: sessionUser.color, avatarSeed: sessionUser.avatarSeed },
    zod4(userSettingsSchema),
  );

  return {
    form,
    user: sessionUser,
    profile: { name: sessionUser.name, phone: sessionUser.phone ?? '' },
  };
};

export const actions: Actions = {
  // Colour and avatar (auto-submitted by the pickers).
  appearance: async (event) => {
    const sessionUser = requireUser(event);

    const form = await superValidate(event, zod4(userSettingsSchema));
    if (!form.valid) return fail(400, { form });

    await updateOwnProfile(sessionUser.id, form.data);

    return { form };
  },

  // Name and phone (LIT-24).
  profile: async (event) => {
    const sessionUser = requireUser(event);
    const data = await event.request.formData();
    const values = { name: String(data.get('name') ?? ''), phone: String(data.get('phone') ?? '') };
    const parsed = readOwnProfileForm(data);
    if (!parsed.ok)
      return fail(400, { profile: { values, errors: userFieldErrors(parsed.errors) } });
    try {
      await updateOwnProfile(sessionUser.id, parsed.data);
    } catch (e) {
      if (e instanceof ForbiddenError)
        return fail(403, { profile: { values, error: m.this_quaint_loris_cure() } });
      throw e;
    }
    return { profile: { ok: true } };
  },
};
