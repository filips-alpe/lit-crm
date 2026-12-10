import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { setPrimaryFile } from '$lib/server/repos/files';
import { fileErrorResponse, fileView, unauthorized } from '$lib/server/files/http';

/**
 * Pin or unpin an attachment as its record's primary image (LIT-33):
 * `POST /files/[id]/primary[?version=]` pins, `DELETE` unpins. Needs WRITE on the parent.
 */
async function set(id: string, url: URL, primary: boolean): Promise<Response> {
  try {
    const expectedVersion = url.searchParams.get('version') ?? undefined;
    const file = await setPrimaryFile(id, primary, { expectedVersion });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
}

export const POST: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  return set(params.id, url, true);
};

export const DELETE: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  return set(params.id, url, false);
};
