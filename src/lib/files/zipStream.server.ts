import { Zip, ZipPassThrough } from 'fflate';
import { zipEntryNames } from './zip';
import type { FileStorage } from './storage/types';

/** One entry to zip: a blob the caller has already authorised, under a name. */
export interface ZipSource {
  name: string;
  key: string;
}

/**
 * A zip of the given blobs, streamed (LIT-32): entries are stored, not recompressed (most office
 * and image files are compressed already), read one at a time, so memory stays at one chunk. A
 * blob missing from storage is left out. Callers authorise and cap the selection first.
 */
export function zipStream(
  storage: FileStorage,
  sources: readonly ZipSource[],
): ReadableStream<Uint8Array> {
  const names = zipEntryNames(sources.map((s) => s.name));
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const zip = new Zip((err, chunk, final) => {
        if (err) {
          controller.error(err);
          return;
        }
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      try {
        for (const [i, source] of sources.entries()) {
          const blob = await storage.get(source.key);
          if (!blob) continue;
          const entry = new ZipPassThrough(names[i]);
          zip.add(entry);
          const reader = blob.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            entry.push(value);
          }
          entry.push(new Uint8Array(0), true);
        }
        zip.end();
      } catch (e) {
        zip.terminate();
        controller.error(e);
      }
    },
  });
}
