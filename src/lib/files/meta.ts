import { z } from 'zod';
import { isStorageKey, storageKeyFromReferences } from './storage/keys';

// A file record's `text` holds this JSON (LIT-31; `primary` and `annotations` are LIT-33's).
const storageKey = z.string().refine(isStorageKey);

export const MAX_ANNOTATIONS = 200;
export const MAX_ANNOTATION_MESSAGE = 500;

const fraction = z.number().finite().min(0).max(1);

/** A rectangle on an image, as fractions (0..1) of its width and height, so it survives resizing.
 *  The rectangle lies inside the image and is not empty. */
export const annotationRectSchema = z
  .object({ x: fraction, y: fraction, width: fraction, height: fraction })
  .refine((r) => r.width > 0 && r.height > 0, { message: 'empty' })
  .refine((r) => r.x + r.width <= 1 + 1e-9 && r.y + r.height <= 1 + 1e-9, {
    message: 'outside',
  });

export type AnnotationRect = z.infer<typeof annotationRectSchema>;

export const annotationMessageSchema = z.string().trim().min(1).max(MAX_ANNOTATION_MESSAGE);

/** One label on an image (LIT-33): the rectangle, its message, who wrote it and when. */
export const annotationSchema = z.object({
  id: z.uuid(),
  x: fraction,
  y: fraction,
  width: fraction,
  height: fraction,
  message: annotationMessageSchema,
  authorId: z.string().nullable(),
  authorName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export type Annotation = z.infer<typeof annotationSchema>;

export const fileMetaSchema = z.object({
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  thumbKey: storageKey.optional(),
  primary: z.boolean().optional(),
  annotations: z.array(annotationSchema).max(MAX_ANNOTATIONS).optional(),
});

export type FileMeta = z.infer<typeof fileMetaSchema>;

export function serializeFileMeta(meta: FileMeta): string {
  return JSON.stringify(fileMetaSchema.parse(meta));
}

/** The metadata in a file record's `text`, or null when it is missing or malformed. */
export function parseFileMeta(text: string | null | undefined): FileMeta | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = fileMetaSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Every blob key a file record points at: its body and, if any, its thumbnail. */
export function fileBlobKeys(references: readonly string[], text: string | null): string[] {
  const keys: string[] = [];
  const body = storageKeyFromReferences(references);
  if (body) keys.push(body);
  const thumb = parseFileMeta(text)?.thumbKey;
  if (thumb && thumb !== body) keys.push(thumb);
  return keys;
}
