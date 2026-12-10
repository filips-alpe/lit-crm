import type { Layout } from '$lib/schemas/types';
import { primaryImages } from '$lib/server/repos/files';

/** The layout shows an attachments area (LIT-31 `file` field), so its records show a primary image. */
export function layoutHasFileField(layout: Layout | null | undefined): boolean {
  return !!layout?.fields.some((f) => f.kind === 'file');
}

/**
 * Add `primaryImageId` (LIT-33) to list rows: the record's primary image when its type's layout has
 * a file field and the reader may see an image under it, else null. One query for the whole page.
 */
export async function withPrimaryImages<T extends { id: string; type: { layout: Layout | null } }>(
  rows: T[],
): Promise<Array<T & { primaryImageId: string | null }>> {
  const ids = rows.filter((r) => layoutHasFileField(r.type.layout)).map((r) => r.id);
  const images = await primaryImages(ids);
  return rows.map((r) => ({ ...r, primaryImageId: images.get(r.id) ?? null }));
}
