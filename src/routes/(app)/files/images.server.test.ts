import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { setFileStorageForTests } from '$lib/files/storage/index.server';
import { primaryImages } from '$lib/server/repos/files';
import type { FileView } from '$lib/server/files/http';
import * as parentFiles from '../data/[id]/files/+server';
import * as primaryRoute from './[id]/primary/+server';
import * as annotationsRoute from './[id]/annotations/+server';

// LIT-33 under RLS (see makeWorld): alice reads and writes R1; bob owns R2; dora reads R2
// through a READ grant only; Rh is hidden. Annotating or pinning needs WRITE on the parent.

let w: World;
let dir: string;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
  dir = await mkdtemp(join(tmpdir(), 'lit-images-route-'));
  setFileStorageForTests(new LocalFileStorage(dir));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  setFileStorageForTests(null);
  await rm(dir, { recursive: true, force: true });
});

const png = async (name: string) =>
  new File(
    [
      await sharp({ create: { width: 8, height: 6, channels: 3, background: '#06c' } })
        .png()
        .toBuffer(),
    ],
    name,
    { type: 'image/png' },
  );
const pdf = () => new File(['%PDF-1.4 hello'], 'a.pdf', { type: 'application/pdf' });

const asUser = (uid: string | null) => ({ user: uid ? { id: uid } : null });
const as = <T>(uid: string | null, fn: () => T | Promise<T>) =>
  runAs(uid ?? w.alice.id, async () => fn());

const attach = (uid: string, parentId: string, files: File[]) =>
  as(uid, async () => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    const res = await parentFiles.POST({
      params: { id: parentId },
      request: new Request('http://localhost/x', { method: 'POST', body: form }),
      locals: asUser(uid),
    } as never);
    expect(res.status).toBe(201);
    return ((await res.json()) as { files: FileView[] }).files;
  });

const pin = (uid: string | null, id: string, version = '', method: 'POST' | 'DELETE' = 'POST') =>
  as(uid, async () =>
    primaryRoute[method]({
      params: { id },
      url: new URL(
        `/files/${id}/primary${version ? `?version=${version}` : ''}`,
        'http://localhost',
      ),
      locals: asUser(uid),
    } as never),
  );
const annotate = (
  uid: string | null,
  id: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  body: unknown,
) =>
  as(uid, async () =>
    annotationsRoute[method]({
      params: { id },
      request: new Request('http://localhost/x', { method, body: JSON.stringify(body) }),
      locals: asUser(uid),
    } as never),
  );
const rect = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
const fileOf = async (res: Response) => ((await res.json()) as { file: FileView }).file;

/** A READ grant on the file itself (reading its parent gives nothing on the file). */
const readFile = (userId: string, recordId: string) =>
  prismaOwner.grant.create({ data: { userId, recordId, level: 'READ' } });

describe('primary image', () => {
  it('pins one image, unpins its siblings, and unpins', async () => {
    const [a, b] = await attach(w.alice.id, w.r1.id, [await png('a.png'), await png('b.png')]);
    const first = await pin(w.alice.id, a.id);
    expect(first.status).toBe(200);
    expect((await fileOf(first)).primary).toBe(true);
    expect((await fileOf(await pin(w.alice.id, b.id))).primary).toBe(true);
    const files = (await (
      await as(w.alice.id, () =>
        parentFiles.GET({
          params: { id: w.r1.id },
          url: new URL('/x', 'http://localhost'),
          locals: asUser(w.alice.id),
        } as never),
      )
    ).json()) as { files: FileView[] };
    expect(files.files.filter((f) => f.primary).map((f) => f.id)).toEqual([b.id]);
    expect((await fileOf(await pin(w.alice.id, b.id, '', 'DELETE'))).primary).toBe(false);
  });

  it('pins even when a pinned sibling is not writable for the pinner: that sibling keeps its pin', async () => {
    const [a, b] = await attach(w.alice.id, w.r1.id, [await png('a.png'), await png('b.png')]);
    expect((await pin(w.alice.id, a.id)).status).toBe(200);
    // A file has its own permissions: make `a` bob's, readable by alice through a READ grant only.
    await prismaOwner.record.update({ where: { id: a.id }, data: { creatorId: w.bob.id } });
    await prismaOwner.grant.create({ data: { userId: w.alice.id, recordId: a.id, level: 'READ' } });
    const res = await pin(w.alice.id, b.id);
    expect(res.status).toBe(200);
    expect((await fileOf(res)).primary).toBe(true);
    const stored = await prismaOwner.record.findUniqueOrThrow({ where: { id: a.id } });
    expect(JSON.parse(stored.text ?? '{}').primary).toBe(true);
  });

  it('primaryImages: the pinned image, else the oldest active image, never a non-image', async () => {
    const [doc, a, b] = await attach(w.alice.id, w.r1.id, [
      pdf(),
      await png('a.png'),
      await png('b.png'),
    ]);
    const get = () => as(w.alice.id, () => primaryImages([w.r1.id, w.r2.id]));
    expect((await get()).get(w.r1.id)).toBe(a.id);
    expect((await get()).has(w.r2.id)).toBe(false);
    await pin(w.alice.id, b.id);
    expect((await get()).get(w.r1.id)).toBe(b.id);
    await pin(w.alice.id, b.id, '', 'DELETE');
    expect((await get()).get(w.r1.id)).toBe(a.id);
    expect((await get()).get(w.r1.id)).not.toBe(doc.id);
  });

  it('refuses a non-image (400), a reader (403), an unreadable file (404) and a stale version (409)', async () => {
    const [doc] = await attach(w.alice.id, w.r1.id, [pdf()]);
    expect((await pin(w.alice.id, doc.id)).status).toBe(400);
    const [img] = await attach(w.bob.id, w.r2.id, [await png('x.png')]);
    expect((await pin(w.dora.id, img.id)).status).toBe(404);
    await readFile(w.dora.id, img.id);
    expect((await pin(w.dora.id, img.id)).status).toBe(403);
    expect((await pin(w.alice.id, img.id)).status).toBe(404);
    expect((await pin(w.bob.id, img.id, 'stale-version')).status).toBe(409);
    expect((await pin(null, img.id)).status).toBe(401);
  });
});

describe('annotations', () => {
  it('adds, updates and deletes, recording the author', async () => {
    const [img] = await attach(w.alice.id, w.r1.id, [await png('a.png')]);
    const added = await annotate(w.alice.id, img.id, 'POST', {
      ...rect,
      message: '  crack  ',
      version: img.version,
    });
    expect(added.status).toBe(201);
    const afterAdd = await fileOf(added);
    expect(afterAdd.annotations).toHaveLength(1);
    const note = afterAdd.annotations[0];
    expect(note).toMatchObject({ ...rect, message: 'crack', authorId: w.alice.id });
    expect(note.authorName).toBeTruthy();
    expect(Date.parse(note.createdAt)).not.toBeNaN();

    const patched = await annotate(w.alice.id, img.id, 'PATCH', {
      id: note.id,
      message: 'big crack',
      x: 0.5,
      version: afterAdd.version,
    });
    expect(patched.status).toBe(200);
    const afterPatch = await fileOf(patched);
    expect(afterPatch.annotations[0]).toMatchObject({
      id: note.id,
      message: 'big crack',
      x: 0.5,
      y: rect.y,
      authorId: w.alice.id,
    });

    const removed = await annotate(w.alice.id, img.id, 'DELETE', {
      id: note.id,
      version: afterPatch.version,
    });
    expect(removed.status).toBe(200);
    expect((await fileOf(removed)).annotations).toEqual([]);
  });

  it('answers 400 for bad coordinates, an empty message, a bad body and a non-image', async () => {
    const [img] = await attach(w.alice.id, w.r1.id, [await png('a.png')]);
    for (const bad of [
      { ...rect, x: 0.9 },
      { ...rect, width: 0 },
      { ...rect, y: -0.1 },
      { ...rect, message: '   ' },
      { ...rect, message: 'x'.repeat(501) },
    ]) {
      const res = await annotate(w.alice.id, img.id, 'POST', { message: 'm', ...bad });
      expect(res.status).toBe(400);
    }
    expect((await annotate(w.alice.id, img.id, 'POST', { message: 'm' })).status).toBe(400);
    const [doc] = await attach(w.alice.id, w.r1.id, [pdf()]);
    expect((await annotate(w.alice.id, doc.id, 'POST', { ...rect, message: 'm' })).status).toBe(
      400,
    );
  });

  it('answers 404 for a missing annotation, 409 for a stale version', async () => {
    const [img] = await attach(w.alice.id, w.r1.id, [await png('a.png')]);
    expect((await annotate(w.alice.id, img.id, 'PATCH', { id: 'nope', message: 'm' })).status).toBe(
      404,
    );
    expect((await annotate(w.alice.id, img.id, 'DELETE', { id: 'nope' })).status).toBe(404);
    const added = await fileOf(
      await annotate(w.alice.id, img.id, 'POST', { ...rect, message: 'one', version: img.version }),
    );
    // img.version is now stale: someone else saved in between.
    const stale = await annotate(w.alice.id, img.id, 'POST', {
      ...rect,
      message: 'two',
      version: img.version,
    });
    expect(stale.status).toBe(409);
    const stillOne = await fileOf(
      await annotate(w.alice.id, img.id, 'PATCH', { id: added.annotations[0].id, message: 'ok' }),
    );
    expect(stillOne.annotations).toHaveLength(1);
  });

  it('needs WRITE: a reader of the file gets 403, an unreadable file 404', async () => {
    const [img] = await attach(w.bob.id, w.r2.id, [await png('a.png')]);
    await readFile(w.dora.id, img.id);
    const added = await fileOf(await annotate(w.bob.id, img.id, 'POST', { ...rect, message: 'b' }));
    const id = added.annotations[0].id;
    expect((await annotate(w.dora.id, img.id, 'POST', { ...rect, message: 'd' })).status).toBe(403);
    expect((await annotate(w.dora.id, img.id, 'PATCH', { id, message: 'd' })).status).toBe(403);
    expect((await annotate(w.dora.id, img.id, 'DELETE', { id })).status).toBe(403);
    expect((await annotate(w.alice.id, img.id, 'POST', { ...rect, message: 'a' })).status).toBe(
      404,
    );
    expect((await annotate(null, img.id, 'POST', { ...rect, message: 'a' })).status).toBe(401);
    // Nothing changed for the owner.
    const kept = await fileOf(await pin(w.bob.id, img.id));
    expect(kept.annotations.map((a) => a.message)).toEqual(['b']);
  });
});
