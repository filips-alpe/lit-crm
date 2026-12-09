import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import {
  deactivateProject,
  getProjectById,
  purgeProject,
  restoreProject,
} from '$lib/server/repos/projects';
import { listProjectHistory } from '$lib/server/repos/history';
import type { HistoryPage } from '$lib/history/types';
import { requireUser } from '$lib/server/auth/requireUser';
import * as m from '$lib/paraglide/messages.js';
import { projectUserChoices, projectWriteFailure, saveProjectForm } from '../projectForm.server';

export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const project = await getProjectById(event.params.id);
  if (!project) throw error(404, m.inner_quick_manatee_taste());
  const [users, history] = await Promise.all([
    project.canWrite ? projectUserChoices([project.assigneeId, project.creatorId]) : [],
    // The history is a side panel: the project page still opens when the door fails.
    listProjectHistory(project.id).catch((err): HistoryPage => {
      console.error('project history failed', err);
      return { entries: [], nextBefore: null };
    }),
  ]);
  return {
    project,
    values: {
      code: project.code,
      description: project.description ?? '',
      color: project.color,
      assigneeId: project.assigneeId ?? '',
      creatorId: project.creatorId ?? '',
    },
    users,
    history,
  };
};

/** After a write the user may have handed the project away and lost sight of it: then the list. */
async function stayOrLeave(id: string) {
  if (!(await getProjectById(id))) throw redirect(303, '/projects');
}

async function statusAction(event: RequestEvent, write: (id: string) => Promise<void>) {
  requireUser(event);
  try {
    await write(event.params.id);
  } catch (e) {
    return projectWriteFailure(e);
  }
  await stayOrLeave(event.params.id);
  return { saved: true };
}

export const actions: Actions = {
  save: async (event) => {
    const user = requireUser(event);
    const result = await saveProjectForm(event.request, user, event.params.id);
    if ('failure' in result) return result.failure;
    await stayOrLeave(result.id);
    return { saved: true };
  },

  deactivate: (event) => statusAction(event, deactivateProject),
  restore: (event) => statusAction(event, restoreProject),

  purge: async (event) => {
    requireUser(event);
    try {
      await purgeProject(event.params.id);
    } catch (e) {
      return projectWriteFailure(e);
    }
    throw redirect(303, '/projects');
  },
};
