import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { LocalFileStorage } from './local.server';
import { S3FileStorage } from './s3.server';
import { createFileStorage, DEFAULT_LOCAL_DIR } from './config.server';
import {
  assertStorageKey,
  isStorageKey,
  newStorageKey,
  storageKeyFromReferences,
  storageReference,
} from './keys';
import { StorageKeyError } from './types';
import { MAX_FILE_BYTES } from '../limits';

const bytes = (text: string) => new TextEncoder().encode(text);

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

describe('storage keys', () => {
  it('generates distinct uuid keys', () => {
    const a = newStorageKey();
    const b = newStorageKey();
    expect(isStorageKey(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it('refuses anything that is not a generated key', () => {
    for (const bad of [
      '',
      '../x',
      'ABCDEF00-0000-4000-8000-000000000000',
      'a/b',
      `${newStorageKey()}/..`,
    ]) {
      expect(() => assertStorageKey(bad), bad).toThrow(StorageKeyError);
    }
  });

  it('round-trips through a record reference', () => {
    const key = newStorageKey();
    expect(storageReference(key)).toBe(`storage:${key}`);
    expect(storageKeyFromReferences(['itcrm:Data:4', storageReference(key)])).toBe(key);
    expect(storageKeyFromReferences(['storage:../../etc/passwd', 'x'])).toBeNull();
  });
});

describe('LocalFileStorage', () => {
  let dir: string;
  let store: LocalFileStorage;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'lit-files-'));
    store = new LocalFileStorage(dir);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('stores, reads back with type and size, and deletes', async () => {
    const key = newStorageKey();
    await store.put(key, bytes('hello'), 'text/plain');
    const blob = await store.get(key);
    expect(blob).not.toBeNull();
    expect(blob?.size).toBe(5);
    expect(blob?.contentType).toBe('text/plain');
    expect(await readAll(blob!.body)).toBe('hello');

    await store.delete(key);
    expect(await store.get(key)).toBeNull();
    expect(await store.has(key)).toBe(false);
  });

  it('shards under the root and leaves no temp files', async () => {
    const key = newStorageKey();
    await store.put(key, bytes('x'), 'text/plain');
    const files = await readdir(path.join(dir, key.slice(0, 2)));
    expect(files.sort()).toEqual([key, `${key}.json`].sort());
  });

  it('returns null for a missing blob and ignores deleting one', async () => {
    const key = newStorageKey();
    expect(await store.get(key)).toBeNull();
    await expect(store.delete(key)).resolves.toBeUndefined();
  });

  it('refuses keys that could escape the root', async () => {
    await expect(store.put('../escape', bytes('x'), 'text/plain')).rejects.toThrow(StorageKeyError);
    await expect(store.get('../../etc/passwd')).rejects.toThrow(StorageKeyError);
    await expect(store.delete('..')).rejects.toThrow(StorageKeyError);
  });

  it('refuses a blob over the size limit', async () => {
    await expect(
      store.put(newStorageKey(), new Uint8Array(MAX_FILE_BYTES + 1), 'application/zip'),
    ).rejects.toThrow(/MAX_FILE_BYTES/);
  });

  it('is served by the app, not a direct URL', async () => {
    expect(await store.headUrl()).toBeNull();
  });
});

describe('S3FileStorage (mocked client)', () => {
  function setup(prefix = 'lit/') {
    const client = new S3Client({
      region: 'eu-north-1',
      credentials: { accessKeyId: 'AKIDTEST', secretAccessKey: 'secret-test' },
    });
    const send = vi.spyOn(client, 'send');
    return { client, send, store: new S3FileStorage(client, 'bucket', prefix) };
  }

  it('puts with bucket, prefixed key, type and length', async () => {
    const { send, store } = setup();
    send.mockResolvedValue({} as never);
    const key = newStorageKey();
    await store.put(key, bytes('abc'), 'image/png');
    const command = send.mock.calls[0][0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: 'bucket',
      Key: `lit/${key}`,
      ContentType: 'image/png',
      ContentLength: 3,
    });
  });

  it('gets a stream with size and type', async () => {
    const { send, store } = setup();
    send.mockResolvedValue({
      Body: { transformToWebStream: () => new Response('data').body },
      ContentLength: 4,
      ContentType: 'text/plain',
    } as never);
    const key = newStorageKey();
    const blob = await store.get(key);
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
    expect(send.mock.calls[0][0].input).toMatchObject({ Bucket: 'bucket', Key: `lit/${key}` });
    expect(blob?.size).toBe(4);
    expect(blob?.contentType).toBe('text/plain');
    expect(await readAll(blob!.body)).toBe('data');
  });

  it('maps NoSuchKey to null and rethrows other errors', async () => {
    const { send, store } = setup();
    send.mockRejectedValueOnce(
      new S3ServiceException({
        name: 'NoSuchKey',
        $fault: 'client',
        $metadata: { httpStatusCode: 404 },
      }),
    );
    expect(await store.get(newStorageKey())).toBeNull();

    send.mockRejectedValueOnce(
      new S3ServiceException({
        name: 'AccessDenied',
        $fault: 'client',
        $metadata: { httpStatusCode: 403 },
      }),
    );
    await expect(store.get(newStorageKey())).rejects.toThrow();
  });

  it('deletes by prefixed key', async () => {
    const { send, store } = setup('');
    send.mockResolvedValue({} as never);
    const key = newStorageKey();
    await store.delete(key);
    expect(send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
    expect(send.mock.calls[0][0].input).toMatchObject({ Bucket: 'bucket', Key: key });
  });

  it('presigns a short GET carrying the app headers, without a network call', async () => {
    const { send, store } = setup();
    const key = newStorageKey();
    const url = new URL(
      await store.headUrl(key, {
        contentDisposition: 'attachment; filename="a.pdf"',
        contentType: 'application/pdf',
      }),
    );
    expect(send).not.toHaveBeenCalled();
    expect(url.pathname).toContain(`lit/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="a.pdf"',
    );
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses invalid keys before calling S3', async () => {
    const { send, store } = setup();
    await expect(store.put('../x', bytes('a'), 'text/plain')).rejects.toThrow(StorageKeyError);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('createFileStorage', () => {
  it('defaults to local in .data/files', () => {
    const store = createFileStorage({});
    expect(store.kind).toBe('local');
    expect(DEFAULT_LOCAL_DIR).toBe('.data/files');
  });

  it('honours FILE_STORAGE_DIR', () => {
    expect(createFileStorage({ FILE_STORAGE: 'local', FILE_STORAGE_DIR: '/tmp/x' }).kind).toBe(
      'local',
    );
  });

  it('builds s3 from bucket and region', () => {
    expect(
      createFileStorage({
        FILE_STORAGE: 's3',
        S3_BUCKET: 'b',
        S3_REGION: 'eu-north-1',
        S3_ENDPOINT: 'http://127.0.0.1:9100',
        S3_FORCE_PATH_STYLE: '1',
      }).kind,
    ).toBe('s3');
  });

  it('refuses incomplete s3 settings and unknown backends', () => {
    expect(() => createFileStorage({ FILE_STORAGE: 's3', S3_BUCKET: 'b' })).toThrow(/S3_REGION/);
    expect(() =>
      createFileStorage({
        FILE_STORAGE: 's3',
        S3_BUCKET: 'b',
        S3_REGION: 'r',
        S3_ACCESS_KEY_ID: 'only-id',
      }),
    ).toThrow(/together/);
    expect(() => createFileStorage({ FILE_STORAGE: 'ftp' })).toThrow(/unknown/);
  });
});
