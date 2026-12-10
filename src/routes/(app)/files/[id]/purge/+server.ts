import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { purgeFile } from '$lib/server/repos/files';
import { fileErrorResponse, unauthorized } from '$lib/server/files/http';

/**
 * Delete a trashed file for good, blobs included (LIT-32): `POST /files/[id]/purge`. Only a
 * file in the trash (409 otherwise), and only by someone who may delete it (the database's
 * call: 403); a file the user cannot read is a 404.
 */
export const POST: RequestHandler = async ({ params, locals }) => {
  if (!locals.user) return unauthorized();
  try {
    await purgeFile(params.id);
    return json({ ok: true });
  } catch (e) {
    return fileErrorResponse(e);
  }
};
