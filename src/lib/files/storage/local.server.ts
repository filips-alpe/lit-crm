import { mkdir, rename, rm, stat, writeFile, readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { assertStorageKey } from './keys';
import type { FileStorage, StoredBlob } from './types';
import { MAX_FILE_BYTES } from '../limits';

interface Meta {
  contentType: string;
}

/**
 * Blobs on local disk under `dir/<first two key chars>/<key>`, with the type
 * in a `<key>.json` sidecar. Writes go to a temp file then rename, so a
 * reader never sees half a blob. Served through the app (headUrl is null).
 */
export class LocalFileStorage implements FileStorage {
  readonly kind = 'local' as const;
  private readonly root: string;

  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  private pathOf(key: string): string {
    assertStorageKey(key);
    return path.join(this.root, key.slice(0, 2), key);
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    if (body.byteLength > MAX_FILE_BYTES) throw new Error('blob exceeds MAX_FILE_BYTES');
    const file = this.pathOf(key);
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      await writeFile(tmp, body, { flag: 'wx' });
      await writeFile(`${file}.json`, JSON.stringify({ contentType } satisfies Meta));
      await rename(tmp, file);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
  }

  async get(key: string): Promise<StoredBlob | null> {
    const file = this.pathOf(key);
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    let contentType: string | null = null;
    try {
      const meta: unknown = JSON.parse(await readFile(`${file}.json`, 'utf8'));
      if (
        meta &&
        typeof meta === 'object' &&
        'contentType' in meta &&
        typeof meta.contentType === 'string'
      )
        contentType = meta.contentType;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
    const body = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
    return { body, size, contentType };
  }

  async delete(key: string): Promise<void> {
    const file = this.pathOf(key);
    await rm(file, { force: true });
    await rm(`${file}.json`, { force: true });
  }

  async headUrl(): Promise<null> {
    return null;
  }

  /** True when a blob exists (tests and the purge check). */
  async has(key: string): Promise<boolean> {
    try {
      await stat(this.pathOf(key));
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
