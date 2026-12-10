import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { prisma } from '$lib/prisma';
import { fileStorage } from '$lib/files/storage/index.server';
import { zipFileName } from '$lib/files/zip';
import { zipStream } from '$lib/files/zipStream.server';
import { projectZipSelection } from '$lib/server/repos/files';
import { fileErrorResponse, notFound, unauthorized } from '$lib/server/files/http';
import { downloadHeaders } from '$lib/files/limits';

/**
 * Download a selection of a project's Files tab as one zip (LIT-32):
 * `GET /projects/[id]/files/zip?id=<fileId>&id=...`. Only files listed in the tab for this user
 * are included (others are silently left out); more than MAX_ZIP_FILES files or MAX_ZIP_BYTES
 * bytes is refused (413) before anything is streamed. Entries are read from storage one by one.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  const ids = [...new Set(url.searchParams.getAll('id').filter(Boolean))];
  if (ids.length === 0) return json({ error: 'no_files' }, { status: 400 });
  try {
    const project = await prisma.project.findUnique({
      where: { id: params.id },
      select: { code: true },
    });
    if (!project) return notFound();
    const files = await projectZipSelection(params.id, ids);
    if (files.length === 0) return notFound();
    const body = zipStream(
      fileStorage(),
      files.flatMap((f) => (f.key ? [{ name: f.name, key: f.key }] : [])),
    );
    return new Response(body, {
      status: 200,
      headers: downloadHeaders(zipFileName(project.code), 'application/zip'),
    });
  } catch (e) {
    return fileErrorResponse(e);
  }
};
