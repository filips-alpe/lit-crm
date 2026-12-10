import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isInlineSafeMime } from '$lib/files/limits';
import { deactivateFile, getFile, renameFile } from '$lib/server/repos/files';
import { blobResponse, fileErrorResponse, fileView, unauthorized } from '$lib/server/files/http';

/**
 * One file (LIT-31). `GET` downloads it after reading its record through the scoped client
 * (a file the user cannot read is a 404); `?inline=1` shows inline-safe types in the browser,
 * everything else is an attachment. `DELETE` trashes it (needs WRITE; `?version=` guards a
 * concurrent edit). `PATCH` renames it (LIT-32): JSON `{ name, version? }`, needs WRITE.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  try {
    const file = await getFile(params.id);
    const inline = url.searchParams.get('inline') === '1' && isInlineSafeMime(file.mime);
    return await blobResponse(file.key, file.name, file.mime, inline);
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const DELETE: RequestHandler = async ({ params, url, locals }) => {
  if (!locals.user) return unauthorized();
  try {
    const expectedVersion = url.searchParams.get('version') ?? undefined;
    const file = await deactivateFile(params.id, { expectedVersion });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'invalid' }, { status: 400 });
  }
  if (typeof body !== 'object' || body === null) return json({ error: 'invalid' }, { status: 400 });
  const { name, version } = body as { name?: unknown; version?: unknown };
  if (typeof name !== 'string' || name.length > 255)
    return json({ error: 'invalid' }, { status: 400 });
  if (version !== undefined && typeof version !== 'string')
    return json({ error: 'invalid' }, { status: 400 });
  try {
    const file = await renameFile(params.id, name, { expectedVersion: version });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};
