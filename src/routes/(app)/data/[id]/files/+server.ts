import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { checkUpload } from '$lib/files/limits';
import { createFile, listFiles, type FileRecord } from '$lib/server/repos/files';
import { fileErrorResponse, fileView, unauthorized } from '$lib/server/files/http';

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
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'invalid_form' }, { status: 400 });
  }
  const uploads = form.getAll('files').filter((v): v is File => typeof v !== 'string');
  if (uploads.length === 0) return json({ error: 'no_files' }, { status: 400 });
  const refusals = checkUpload(uploads.map((f) => ({ name: f.name, size: f.size, type: f.type })));
  if (refusals.length > 0) return json({ error: 'refused', refusals }, { status: 400 });

  const created: FileRecord[] = [];
  for (const upload of uploads) {
    try {
      const body = new Uint8Array(await upload.arrayBuffer());
      created.push(
        await createFile({ parentId: params.id }, { name: upload.name, type: upload.type, body }),
      );
    } catch (e) {
      const res = fileErrorResponse(e);
      const error = ((await res.json()) as { error: string }).error;
      return json({ error, files: created.map(fileView) }, { status: res.status });
    }
  }
  return json({ files: created.map(fileView) }, { status: 201 });
};
