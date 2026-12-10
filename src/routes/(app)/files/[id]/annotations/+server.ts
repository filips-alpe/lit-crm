import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { addAnnotation, deleteAnnotation, updateAnnotation } from '$lib/server/repos/files';
import { fileErrorResponse, fileView, unauthorized } from '$lib/server/files/http';

// Annotations on an image file (LIT-33). JSON bodies; `version` is the file's version as the
// editor loaded it, so a stale edit is a 409 instead of overwriting someone else's labels.
//   POST   { x, y, width, height, message, version? }            add
//   PATCH  { id, x?, y?, width?, height?, message?, version? }   move / resize / relabel
//   DELETE { id, version? }                                      remove
// Coordinates are fractions (0..1) of the image size; the repo validates them.

const num = z.number().finite();
const version = z.string().optional();
const addBody = z.object({
  x: num,
  y: num,
  width: num,
  height: num,
  message: z.string(),
  version,
});
const patchBody = z.object({
  id: z.string(),
  x: num.optional(),
  y: num.optional(),
  width: num.optional(),
  height: num.optional(),
  message: z.string().optional(),
  version,
});
const deleteBody = z.object({ id: z.string(), version });

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T | null> {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const invalid = () => json({ error: 'invalid' }, { status: 400 });

export const POST: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  const input = await body(request, addBody);
  if (!input) return invalid();
  const { version: expectedVersion, ...annotation } = input;
  try {
    const file = await addAnnotation(params.id, annotation, { expectedVersion });
    return json({ file: fileView(file) }, { status: 201 });
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const PATCH: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  const input = await body(request, patchBody);
  if (!input) return invalid();
  const { id, version: expectedVersion, ...patch } = input;
  try {
    const file = await updateAnnotation(params.id, id, patch, { expectedVersion });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};

export const DELETE: RequestHandler = async ({ params, request, locals }) => {
  if (!locals.user) return unauthorized();
  const input = await body(request, deleteBody);
  if (!input) return invalid();
  try {
    const file = await deleteAnnotation(params.id, input.id, {
      expectedVersion: input.version,
    });
    return json({ file: fileView(file) });
  } catch (e) {
    return fileErrorResponse(e);
  }
};
