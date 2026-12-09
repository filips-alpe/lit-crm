import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import { DEFAULT_PROJECT_COLOR } from '$lib/schemas/projects';
import { projectUserChoices, saveProjectForm } from '../projectForm.server';

export const load: PageServerLoad = async (event) => {
  const user = requireUser(event);
  return {
    values: {
      code: '',
      description: '',
      color: DEFAULT_PROJECT_COLOR,
      assigneeId: '',
      creatorId: user.id,
    },
    users: await projectUserChoices([user.id]),
  };
};

export const actions: Actions = {
  save: async (event) => {
    const user = requireUser(event);
    const result = await saveProjectForm(event.request, user, null);
    if ('failure' in result) return result.failure;
    throw redirect(303, `/projects/${result.id}`);
  },
};
