import { json } from '@sveltejs/kit';
import { ForbiddenError } from '$lib/server/db/errors';
import { RecordConflictError } from '$lib/recordMerge';
import { downloadHeaders } from '$lib/files/limits';
import { fileStorage } from '$lib/files/storage/index.server';
import { THUMB_MIME } from '$lib/files/thumbnail.server';
import { FileNotFoundError, FileRefusedError, type FileRecord } from '$lib/server/repos/files';
import { RecordNotInactiveError } from '$lib/server/repos/records';

// LIT-31 file endpoints share these: what a file looks like on the wire (never its storage key)
// and how a repo refusal becomes a status. Authorisation is always the repo's (the scoped
// client): a file or parent the user cannot read is a 404, whatever the reason.

export interface FileView {
  id: string;
  name: string;
  mime: string;
  size: number | null;
  width: number | null;
  height: number | null;
  thumbnail: boolean;
  parentId: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  version: string;
}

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
  };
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
