import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { restoreFile } from '$lib/server/repos/files';
import { fileErrorResponse, fileView, unauthorized } from '$lib/server/files/http';

/** Bring a trashed file back (LIT-31): `POST /files/[id]/restore[?version=]`, needs WRITE. */
export const POST: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  try {
    const expectedVersion = url.searchParams.get('version') ?? undefined;
    const file = await restoreFile(params.id, { expectedVersion });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};
