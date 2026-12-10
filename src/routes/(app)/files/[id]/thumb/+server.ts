import type { RequestHandler } from './$types';
import { getFile } from '$lib/server/repos/files';
import {
  blobResponse,
  fileErrorResponse,
  notFound,
  THUMB_MIME,
  thumbName,
  unauthorized,
} from '$lib/server/files/http';

/** The WebP thumbnail of an image file (LIT-31); a file without one is a 404. */
export const GET: RequestHandler = async ({ params, locals }) => {
  if (!locals.user) return unauthorized();
  try {
    const file = await getFile(params.id);
    const key = file.meta?.thumbKey;
    if (!key) return notFound();
    return await blobResponse(key, thumbName(file.name), THUMB_MIME, true);
  } catch (e) {
    return fileErrorResponse(e);
  }
};
