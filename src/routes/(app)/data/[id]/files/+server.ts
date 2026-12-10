import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listFiles } from '$lib/server/repos/files';
import { fileErrorResponse, fileView, unauthorized, uploadResponse } from '$lib/server/files/http';

/**
 * Files of one record (LIT-31). `GET /data/[id]/files[?status=INACTIVE|all]` lists them;
 * `POST` takes a multipart `files` field (several allowed). The whole upload is checked against
 * the limits before anything is stored; a record the user cannot read is a 404, one they cannot
 * write is a 403 (the repo decides, in the database).
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  const raw = url.searchParams.get('status');
  const status = raw === 'INACTIVE' || raw === 'all' ? raw : 'ACTIVE';
  try {
    const files = await listFiles({ parentId: params.id }, { status });
    return json({ files: files.map(fileView) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const POST: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  return uploadResponse(request, { parentId: params.id });
};
