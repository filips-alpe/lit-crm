import { json } from '@sveltejs/kit';
import { ForbiddenError } from '$lib/server/db/errors';
import { RecordConflictError } from '$lib/recordMerge';
import { checkUpload, downloadHeaders } from '$lib/files/limits';
import { fileStorage } from '$lib/files/storage/index.server';
import { THUMB_MIME } from '$lib/files/thumbnail.server';
import {
  FileNotFoundError,
  FileRefusedError,
  ZipTooLargeError,
  createFile,
  type FileTarget,
  type FileRecord,
  type ProjectFileEntry,
} from '$lib/server/repos/files';
import { RecordNotInactiveError } from '$lib/server/repos/records';
import type { FileView, ProjectFileView } from '$lib/files/view';

// LIT-31 file endpoints share these: what a file looks like on the wire (never its storage key)
// and how a repo refusal becomes a status. Authorisation is always the repo's (the scoped
// client): a file or parent the user cannot read is a 404, whatever the reason.

export type { FileView, ProjectFileView };

export function fileView(f: FileRecord): FileView {
  return {
    id: f.id,
    name: f.name,
    mime: f.mime,
    size: f.meta?.size ?? null,
    width: f.meta?.width ?? null,
    height: f.meta?.height ?? null,
    thumbnail: !!f.meta?.thumbKey,
    parentId: f.parentId,
    status: f.status,
    createdAt: f.createdAt.toISOString(),
    version: f.version,
    primary: !!f.meta?.primary,
    annotations: f.meta?.annotations ?? [],
  };
}

export function projectFileView(e: ProjectFileEntry): ProjectFileView {
  return { ...fileView(e.file), record: e.record };
}

export const unauthorized = () => json({ error: 'unauthorized' }, { status: 401 });
export const notFound = () => json({ error: 'not_found' }, { status: 404 });

/** A repo error as a JSON response, or rethrow anything unexpected (a 500). */
export function fileErrorResponse(e: unknown): Response {
  if (e instanceof FileNotFoundError) return notFound();
  if (e instanceof ForbiddenError) return json({ error: 'forbidden' }, { status: 403 });
  if (e instanceof FileRefusedError) return json({ error: e.reason }, { status: 400 });
  if (e instanceof RecordConflictError) return json({ error: 'conflict' }, { status: 409 });
  if (e instanceof RecordNotInactiveError) return json({ error: 'not_inactive' }, { status: 409 });
  if (e instanceof ZipTooLargeError) return json({ error: `zip_${e.reason}` }, { status: 413 });
  throw e;
}

/**
 * Stream one blob of a file the caller has already read through the scoped client. S3 answers
 * with a short-lived presigned redirect; local storage streams the bytes. A missing blob is 404.
 */
export async function blobResponse(
  key: string | null | undefined,
  filename: string,
  mime: string,
  wantInline: boolean,
): Promise<Response> {
  if (!key) return notFound();
  const headers = downloadHeaders(filename, mime, wantInline);
  const storage = fileStorage();
  const url = await storage.headUrl(key, {
    contentDisposition: headers['Content-Disposition'],
    contentType: headers['Content-Type'],
  });
  if (url)
    return new Response(null, {
      status: 302,
      headers: { Location: url, 'Cache-Control': 'private, no-store' },
    });
  const blob = await storage.get(key);
  if (!blob) return notFound();
  if (blob.size !== null) headers['Content-Length'] = String(blob.size);
  return new Response(blob.body, { status: 200, headers });
}

/** A thumbnail is a WebP named after its file, always inline. */
export function thumbName(name: string): string {
  return `${name.replace(/\.[^.]*$/, '') || 'file'}.webp`;
}
export { THUMB_MIME };

/**
 * A multipart `files` upload (several allowed) into a record or a project. The whole upload is
 * checked against the limits before anything is stored; a later failure answers with the files
 * stored so far (each failed file's blobs are removed by `createFile`).
 */
export async function uploadResponse(request: Request, target: FileTarget): Promise<Response> {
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
      created.push(await createFile(target, { name: upload.name, type: upload.type, body }));
    } catch (e) {
      const res = fileErrorResponse(e);
      const error = ((await res.json()) as { error: string }).error;
      return json({ error, files: created.map(fileView) }, { status: res.status });
    }
  }
  return json({ files: created.map(fileView) }, { status: 201 });
}
