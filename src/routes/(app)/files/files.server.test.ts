import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { MAX_FILE_BYTES, MAX_FILES_PER_UPLOAD } from '$lib/files/limits';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { setFileStorageForTests } from '$lib/files/storage/index.server';
import { listRecordHistory } from '$lib/server/repos/history';
import type { FileView } from '$lib/server/files/http';
import * as parentFiles from '../data/[id]/files/+server';
import * as fileRoute from './[id]/+server';
import * as restoreRoute from './[id]/restore/+server';
import * as thumbRoute from './[id]/thumb/+server';

// LIT-31 endpoints under RLS (see makeWorld): alice reads R1 and writes it; bob owns R2; dora
// reads R2 through a READ grant; Rh is hidden from everyone but an admin.

let w: World;
let dir: string;
let store: LocalFileStorage;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
  dir = await mkdtemp(join(tmpdir(), 'lit-files-route-'));
  store = new LocalFileStorage(dir);
  setFileStorageForTests(store);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  setFileStorageForTests(null);
  await rm(dir, { recursive: true, force: true });
});

const pdf = (name = 'report.pdf') =>
  new File(['%PDF-1.4 hello'], name, { type: 'application/pdf' });
const png = async (name = 'photo.png') =>
  new File(
    [
      await sharp({ create: { width: 4, height: 3, channels: 3, background: '#c00' } })
        .png()
        .toBuffer(),
    ],
    name,
    { type: 'image/png' },
  );

const asUser = (uid: string | null) => ({ user: uid ? { id: uid } : null });
const as = <T>(uid: string | null, fn: () => T | Promise<T>) =>
  runAs(uid ?? w.alice.id, async () => fn());

const upload = (uid: string | null, parentId: string, files: File[]) =>
  as(uid, () => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    return parentFiles.POST({
      params: { id: parentId },
      request: new Request('http://localhost/x', { method: 'POST', body: form }),
      locals: asUser(uid),
    } as never);
  });
const list = (uid: string | null, parentId: string, search = '') =>
  as(uid, () =>
    parentFiles.GET({
      params: { id: parentId },
      url: new URL(`/data/${parentId}/files${search}`, 'http://localhost'),
      locals: asUser(uid),
    } as never),
  );
const call = (
  handler: (e: never) => Promise<Response> | Response,
  uid: string | null,
  id: string,
  search = '',
) =>
  as(uid, async () =>
    handler({
      params: { id },
      url: new URL(`/files/${id}${search}`, 'http://localhost'),
      locals: asUser(uid),
    } as never),
  );
const download = (uid: string | null, id: string, search = '') =>
  call(fileRoute.GET, uid, id, search);
const trash = (uid: string | null, id: string) => call(fileRoute.DELETE, uid, id);
const restore = (uid: string | null, id: string) => call(restoreRoute.POST, uid, id);
const thumb = (uid: string | null, id: string) => call(thumbRoute.GET, uid, id);

const uploaded = async (res: Response) => ((await res.json()) as { files: FileView[] }).files;
const attach = async (uid: string, parentId: string, files: File[]) => {
  const res = await upload(uid, parentId, files);
  expect(res.status).toBe(201);
  return uploaded(res);
};
const blobCount = async () =>
  await prismaOwner.record.count({ where: { typeId: 'lit-type-file' } });

describe('signed out', () => {
  it('answers 401 JSON on every endpoint', async () => {
    const [f] = await attach(w.alice.id, w.r1.id, [pdf()]);
    for (const res of [
      await upload(null, w.r1.id, [pdf()]),
      await list(null, w.r1.id),
      await download(null, f.id),
      await trash(null, f.id),
      await restore(null, f.id),
      await thumb(null, f.id),
    ]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });
});

describe('POST /data/[id]/files', () => {
  it('stores several files, lists them without a storage key, and thumbnails an image', async () => {
    const files = await attach(w.alice.id, w.r1.id, [pdf('a.pdf'), await png('b.png')]);
    expect(files.map((f) => f.name)).toEqual(['a.pdf', 'b.png']);
    expect(files[0]).toMatchObject({ mime: 'application/pdf', size: 14, thumbnail: false });
    expect(files[1]).toMatchObject({ mime: 'image/png', width: 4, height: 3, thumbnail: true });
    expect(JSON.stringify(files)).not.toMatch(/storage:|"key"|thumbKey/);

    const listed = (await (await list(w.alice.id, w.r1.id)).json()) as { files: FileView[] };
    expect(listed.files.map((f) => f.name)).toEqual(['a.pdf', 'b.png']);
  });

  it('refuses the whole upload before storing anything when one file breaks a limit', async () => {
    const bad = new File(['MZ'], 'run.exe', { type: 'application/x-msdownload' });
    let res = await upload(w.alice.id, w.r1.id, [pdf(), bad]);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: 'refused',
      refusals: [{ reason: 'type', name: 'run.exe' }],
    });

    const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'big.pdf', {
      type: 'application/pdf',
    });
    res = await upload(w.alice.id, w.r1.id, [pdf(), big]);
    expect(await res.json()).toMatchObject({
      refusals: [{ reason: 'too_large', name: 'big.pdf' }],
    });

    const many = Array.from({ length: MAX_FILES_PER_UPLOAD + 1 }, (_, i) => pdf(`f${i}.pdf`));
    res = await upload(w.alice.id, w.r1.id, many);
    expect(await res.json()).toMatchObject({ refusals: [{ reason: 'too_many' }] });

    res = await upload(w.alice.id, w.r1.id, [
      new File([], 'empty.pdf', { type: 'application/pdf' }),
    ]);
    expect(await res.json()).toMatchObject({ refusals: [{ reason: 'empty' }] });

    expect(await blobCount()).toBe(0);
  });

  it('answers 400 when no file is sent', async () => {
    const res = await upload(w.alice.id, w.r1.id, []);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'no_files' });
  });

  it('is 404 for a record the user cannot read and 403 for one they can only read', async () => {
    expect((await upload(w.alice.id, w.rh.id, [pdf()])).status).toBe(404);
    expect((await upload(w.alice.id, w.r2.id, [pdf()])).status).toBe(404);
    expect((await upload(w.dora.id, w.r2.id, [pdf()])).status).toBe(403);
    expect(await blobCount()).toBe(0);
  });
});

describe('GET /files/[id]', () => {
  it('downloads with safe headers: attachment for a PDF, inline only for a PNG on request', async () => {
    const [doc, img] = await attach(w.alice.id, w.r1.id, [pdf('report.pdf'), await png()]);

    const res = await download(w.alice.id, doc.id, '?inline=1');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await res.text()).toBe('%PDF-1.4 hello');

    expect((await download(w.alice.id, img.id)).headers.get('Content-Disposition')).toMatch(
      /^attachment;/,
    );
    const inline = await download(w.alice.id, img.id, '?inline=1');
    expect(inline.headers.get('Content-Disposition')).toMatch(/^inline;/);
    expect(inline.headers.get('Content-Type')).toBe('image/png');
  });

  it('serves an SVG only as an attachment', async () => {
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'logo.svg', {
      type: 'image/svg+xml',
    });
    const [f] = await attach(w.alice.id, w.r1.id, [svg]);
    const res = await download(w.alice.id, f.id, '?inline=1');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect(f.thumbnail).toBe(false);
  });

  it('is 404 for a file the user cannot read and for a missing file', async () => {
    const [f] = await attach(w.alice.id, w.r1.id, [pdf()]);
    expect((await download(w.bob.id, f.id)).status).toBe(404);
    expect((await download(w.alice.id, 'no-such-file')).status).toBe(404);
  });

  it("decides by the file's own hidden flag, not its parent's", async () => {
    // A file under a hidden record keeps its own permissions: its creator still reads it.
    const [underHidden] = await attach(w.alice.id, w.r1.id, [pdf()]);
    await prismaOwner.record.update({ where: { id: underHidden.id }, data: { recordId: w.rh.id } });
    expect((await download(w.alice.id, underHidden.id)).status).toBe(200);

    // A hidden file is admin-only, even for its creator who reads the parent.
    const [hidden] = await attach(w.alice.id, w.r1.id, [pdf()]);
    await prismaOwner.record.update({ where: { id: hidden.id }, data: { hidden: true } });
    expect((await download(w.alice.id, hidden.id)).status).toBe(404);
  });

  it('lets a READ grantee of the file download it; reading the parent alone gives 404', async () => {
    const [f] = await attach(w.bob.id, w.r2.id, [pdf()]);
    expect((await download(w.dora.id, f.id)).status).toBe(404);
    await prismaOwner.grant.create({ data: { userId: w.dora.id, recordId: f.id, level: 'READ' } });
    expect((await download(w.dora.id, f.id)).status).toBe(200);
  });
});

describe('GET /files/[id]/thumb', () => {
  it('serves the WebP thumbnail inline; a file without one is 404; unreadable is 404', async () => {
    const [doc, img] = await attach(w.alice.id, w.r1.id, [pdf(), await png('shot.png')]);
    const res = await thumb(w.alice.id, img.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('Content-Disposition')).toMatch(/^inline; filename="shot.webp"/);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.format).toBe('webp');

    expect((await thumb(w.alice.id, doc.id)).status).toBe(404);
    expect((await thumb(w.bob.id, img.id)).status).toBe(404);
  });
});

describe('trash and restore', () => {
  it('trashes a file out of the list and restores it; a reader cannot', async () => {
    const [f] = await attach(w.bob.id, w.r2.id, [pdf()]);
    await prismaOwner.grant.create({ data: { userId: w.dora.id, recordId: f.id, level: 'READ' } });

    expect((await trash(w.dora.id, f.id)).status).toBe(403);
    expect((await trash(w.alice.id, f.id)).status).toBe(404);

    const res = await trash(w.bob.id, f.id);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { file: FileView }).file.status).toBe('INACTIVE');
    expect(((await (await list(w.bob.id, w.r2.id)).json()) as { files: FileView[] }).files).toEqual(
      [],
    );
    const bin = (await (await list(w.bob.id, w.r2.id, '?status=INACTIVE')).json()) as {
      files: FileView[];
    };
    expect(bin.files.map((x) => x.id)).toEqual([f.id]);

    expect((await restore(w.dora.id, f.id)).status).toBe(403);
    const back = await restore(w.bob.id, f.id);
    expect(back.status).toBe(200);
    expect(((await back.json()) as { file: FileView }).file.status).toBe('ACTIVE');
  });

  it('refuses a stale version with 409', async () => {
    const [f] = await attach(w.alice.id, w.r1.id, [pdf()]);
    const res = await call(fileRoute.DELETE, w.alice.id, f.id, '?version=1999-01-01T00:00:00.000Z');
    expect(res.status).toBe(409);
  });
});

describe('the parent history', () => {
  const fileEntries = async (uid: string, parentId: string) =>
    (await runAs(uid, () => listRecordHistory(parentId))).entries.filter((e) => e.kind === 'file');

  it('shows file entries to a reader of the file, not to a reader of the parent alone', async () => {
    const [f] = await attach(w.bob.id, w.r2.id, [pdf('contract.pdf')]);
    await trash(w.bob.id, f.id);

    const seen = await fileEntries(w.bob.id, w.r2.id);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.map((e) => e.fileName)).toContain('contract.pdf');
    expect(seen.some((e) => e.action === 'INSERT')).toBe(true);
    expect(JSON.stringify(seen)).toContain('INACTIVE');
    expect((await fileEntries(w.admin.id, w.r2.id)).length).toBe(seen.length);

    // dora reads R2 but not the file
    expect(await fileEntries(w.dora.id, w.r2.id)).toEqual([]);
    await prismaOwner.grant.create({ data: { userId: w.dora.id, recordId: f.id, level: 'READ' } });
    expect((await fileEntries(w.dora.id, w.r2.id)).length).toBe(seen.length);

    // alice reads neither
    expect(await fileEntries(w.alice.id, w.r2.id)).toEqual([]);
  });

  it('shows the entries of a purged file to the admin alone', async () => {
    const [f] = await attach(w.bob.id, w.r2.id, [pdf('gone.pdf')]);
    await runAs(w.bob.id, () => prisma.record.delete({ where: { id: f.id } }));
    expect(await fileEntries(w.bob.id, w.r2.id)).toEqual([]);
    expect((await fileEntries(w.admin.id, w.r2.id)).map((e) => e.fileName)).toContain('gone.pdf');
  });
});
