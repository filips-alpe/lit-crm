import { z } from 'zod';
import { isStorageKey, storageKeyFromReferences } from './storage/keys';

// A file record's `text` holds this JSON (LIT-31; `primary` and `annotations` are LIT-33's).
const storageKey = z.string().refine(isStorageKey);

export const fileMetaSchema = z.object({
  size: z.number().int().nonnegative(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  thumbKey: storageKey.optional(),
  primary: z.boolean().optional(),
  annotations: z.array(z.unknown()).optional(),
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
