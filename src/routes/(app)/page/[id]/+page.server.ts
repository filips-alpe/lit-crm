import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { requireUser } from '$lib/server/auth/requireUser';
import { loadBestPageInput } from '$lib/server/repos/bestPage';
import { buildBestPage } from '$lib/bestPage/assemble';
import { listRecordHistory } from '$lib/server/repos/history';
import type { HistoryPage } from '$lib/history/types';
import * as m from '$lib/paraglide/messages.js';
import { primaryImages } from '$lib/server/repos/files';
import { layoutHasFileField } from '$lib/server/files/primary';

// The best page of any record: assembled on the server into plain data, so the
// same page renders from SSR and after a client-side navigation.
export const load: PageServerLoad = async (event) => {
  requireUser(event);
  const input = await loadBestPageInput(event.params.id);
  if (!input) error(404, m.cozy_late_capybara_greet());
  // The history is a side panel: the page still opens when the door fails.
  const history = await listRecordHistory(event.params.id).catch((err): HistoryPage => {
    console.error('record history failed', err);
    return { entries: [], nextBefore: null };
  });
  // LIT-33: the record's primary image, when its layout has attachments.
  const primaryImageId = layoutHasFileField(input.type.layout)
    ? ((await primaryImages([event.params.id])).get(event.params.id) ?? null)
    : null;
  return { page: buildBestPage(input), layout: input.type.layout, history, primaryImageId };
};
