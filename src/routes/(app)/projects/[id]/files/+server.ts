import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { listProjectFiles } from '$lib/server/repos/files';
import {
  fileErrorResponse,
  projectFileView,
  unauthorized,
  uploadResponse,
} from '$lib/server/files/http';

/**
 * A project's Files tab (LIT-32). `GET /projects/[id]/files[?status=INACTIVE|all]` lists the
 * project's own files (in that status) and, after them, the active attachments of its active
 * records, each with its record (`record: null` for a project file). `POST` uploads project
 * files (multipart `files`, several allowed, LIT-31 limits). A project the user cannot read is
 * a 404; whether they may put a file into it is the link policy's call (403).
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  const raw = url.searchParams.get('status');
  const status = raw === 'INACTIVE' || raw === 'all' ? raw : 'ACTIVE';
  try {
    const entries = await listProjectFiles(params.id, { status });
    return json({ files: entries.map(projectFileView) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const POST: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  return uploadResponse(request, { projectId: params.id });
};
