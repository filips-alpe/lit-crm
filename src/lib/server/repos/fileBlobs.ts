import { prisma } from '$lib/prisma';
import { fileBlobKeys } from '$lib/files/meta';
import { fileStorage } from '$lib/files/storage/index.server';

/**
 * The blob keys a purge of `id` would orphan: the file itself when `id` is a file, and every
 * file under it (hidden ones too; the purge trigger removes those rows). Read through the
 * `lit_record_file_blobs` door, which answers only a caller who may write `id`. Must run
 * BEFORE the delete: afterwards the rows are gone.
 */
export async function purgeableBlobKeys(id: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ references: string[]; text: string | null }[]>`
    SELECT "references", "text" FROM lit_record_file_blobs(${id})`;
  return [...new Set(rows.flatMap((r) => fileBlobKeys(r.references, r.text)))];
}

/**
 * Deletes blobs whose records are gone. A failure leaves an orphan blob (unreachable: no
 * record names it), never a broken record, so it is logged rather than thrown.
 */
export async function deleteBlobs(keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  const storage = fileStorage();
  const results = await Promise.allSettled(keys.map((key) => storage.delete(key)));
  results.forEach((r, i) => {
    if (r.status === 'rejected') console.error(`blob ${keys[i]} not deleted`, r.reason);
  });
}
