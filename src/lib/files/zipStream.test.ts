import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import type { FileStorage, StoredBlob } from '$lib/files/storage/types';
import { zipStream } from './zipStream.server';

function memoryStorage(blobs: Record<string, string>): FileStorage {
  return {
    kind: 'local',
    async put() {},
    async delete() {},
    async headUrl() {
      return null;
    },
    async get(key): Promise<StoredBlob | null> {
      const text = blobs[key];
      if (text === undefined) return null;
      const bytes = new TextEncoder().encode(text);
      return {
        size: bytes.byteLength,
        contentType: 'text/plain',
        body: new ReadableStream({
          start(c) {
            // two chunks, to prove entries are streamed piecewise
            c.enqueue(bytes.slice(0, 1));
            c.enqueue(bytes.slice(1));
            c.close();
          },
        }),
      };
    },
  };
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

describe('zipStream', () => {
  it('zips each blob under a unique name and skips missing blobs', async () => {
    const storage = memoryStorage({ k1: 'hello', k2: 'world', k3: '' });
    const bytes = await collect(
      zipStream(storage, [
        { name: 'a.txt', key: 'k1' },
        { name: 'a.txt', key: 'k2' },
        { name: 'gone.txt', key: 'missing' },
      ]),
    );
    const entries = unzipSync(bytes);
    expect(Object.keys(entries).sort()).toEqual(['a (2).txt', 'a.txt']);
    expect(new TextDecoder().decode(entries['a.txt'])).toBe('hello');
    expect(new TextDecoder().decode(entries['a (2).txt'])).toBe('world');
  });

  it('yields a valid empty zip for no sources', async () => {
    const bytes = await collect(zipStream(memoryStorage({}), []));
    expect(Object.keys(unzipSync(bytes))).toEqual([]);
  });
});
