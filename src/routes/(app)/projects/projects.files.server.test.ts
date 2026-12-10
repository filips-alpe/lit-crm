import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { setFileStorageForTests } from '$lib/files/storage/index.server';
import { parseFileMeta, serializeFileMeta } from '$lib/files/meta';
import { MAX_ZIP_FILES } from '$lib/server/repos/files';
import type { ProjectFileView } from '$lib/files/view';
import * as filesRoute from './[id]/files/+server';
import * as zipRoute from './[id]/files/zip/+server';
import * as fileRoute from '../files/[id]/+server';
import * as purgeRoute from '../files/[id]/purge/+server';
import * as parentFiles from '../data/[id]/files/+server';

// LIT-32 endpoints under RLS (see makeWorld): alice created project P (R1 is linked to it).
// bob has no access to P; a READ grant gives him the tab without the right to add to it.

let w: World;
let dir: string;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
  dir = await mkdtemp(join(tmpdir(), 'lit-project-files-route-'));
  setFileStorageForTests(new LocalFileStorage(dir));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  setFileStorageForTests(null);
  await rm(dir, { recursive: true, force: true });
});

const pdf = (name: string, body = '%PDF-1.4 hello') =>
  new File([body], name, { type: 'application/pdf' });
const asUser = (uid: string | null) => ({ user: uid ? { id: uid } : null });
const as = <T>(uid: string | null, fn: () => T | Promise<T>) =>
  runAs(uid ?? w.alice.id, async () => fn());

const upload = (uid: string | null, files: File[], projectId = w.project.id) =>
  as(uid, () => {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    return filesRoute.POST({
      params: { id: projectId },
      request: new Request('http://localhost/x', { method: 'POST', body: form }),
      locals: asUser(uid),
    } as never);
  });
const list = (uid: string | null, search = '') =>
  as(uid, () =>
    filesRoute.GET({
      params: { id: w.project.id },
      url: new URL(`/projects/${w.project.id}/files${search}`, 'http://localhost'),
      locals: asUser(uid),
    } as never),
  );
const zip = (uid: string | null, ids: string[], projectId = w.project.id) =>
  as(uid, () =>
    zipRoute.GET({
      params: { id: projectId },
      url: new URL(
        `/projects/${projectId}/files/zip?${ids.map((i) => `id=${i}`).join('&')}`,
        'http://localhost',
      ),
      locals: asUser(uid),
    } as never),
  );
const rename = (uid: string | null, id: string, body: unknown) =>
  as(uid, () =>
    fileRoute.PATCH({
      params: { id },
      request: new Request('http://localhost/x', {
        method: 'PATCH',
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      locals: asUser(uid),
    } as never),
  );
const trash = (uid: string, id: string) =>
  as(uid, () =>
    fileRoute.DELETE({
      params: { id },
      url: new URL(`/files/${id}`, 'http://localhost'),
      locals: asUser(uid),
    } as never),
  );
const purge = (uid: string | null, id: string) =>
  as(uid, () => purgeRoute.POST({ params: { id }, locals: asUser(uid) } as never));

const listed = async (res: Response) => ((await res.json()) as { files: ProjectFileView[] }).files;
const put = async (uid: string, files: File[]) => {
  const res = await upload(uid, files);
  expect(res.status).toBe(201);
  return ((await res.json()) as { files: { id: string; name: string }[] }).files;
};
const attachToR1 = async (name: string) => {
  const form = new FormData();
  form.append('files', pdf(name));
  const res = await as(w.alice.id, () =>
    parentFiles.POST({
      params: { id: w.r1.id },
      request: new Request('http://localhost/x', { method: 'POST', body: form }),
      locals: asUser(w.alice.id),
    } as never),
  );
  expect(res.status).toBe(201);
  return ((await res.json()) as { files: { id: string }[] }).files[0];
};
const readGrant = (userId: string) =>
  prismaOwner.grant.create({ data: { userId, projectId: w.project.id, level: 'READ' } });

describe('signed out', () => {
  it('answers 401 JSON', async () => {
    const [f] = await put(w.alice.id, [pdf('a.pdf')]);
    for (const res of [
      await upload(null, [pdf('b.pdf')]),
      await list(null),
      await zip(null, [f.id]),
      await rename(null, f.id, { name: 'x.pdf' }),
      await purge(null, f.id),
    ]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'unauthorized' });
    }
  });
});

describe('project files', () => {
  it('uploads, then lists project files before record attachments with their record', async () => {
    await put(w.alice.id, [pdf('brief.pdf'), pdf('notes.pdf')]);
    await attachToR1('r1.pdf');
    const files = await listed(await list(w.alice.id));
    expect(files.map((f) => f.name)).toEqual(['brief.pdf', 'notes.pdf', 'r1.pdf']);
    expect(files[0].record).toBeNull();
    expect(files[2].record).toMatchObject({ id: w.r1.id, title: 'R1' });
    expect(JSON.stringify(files)).not.toMatch(/storage:|"key"/);
  });

  it('refuses an upload by a reader (403) and shows a project nobody may read as 404', async () => {
    await readGrant(w.bob.id);
    expect((await upload(w.bob.id, [pdf('x.pdf')])).status).toBe(403);
    expect((await list(w.bob.id)).status).toBe(200);
    expect((await list(w.dora.id)).status).toBe(404);
    expect((await upload(w.dora.id, [pdf('x.pdf')])).status).toBe(404);
  });

  it('lists the trash with status=INACTIVE', async () => {
    const [f] = await put(w.alice.id, [pdf('a.pdf'), pdf('b.pdf')]);
    expect((await trash(w.alice.id, f.id)).status).toBe(200);
    expect((await listed(await list(w.alice.id))).map((x) => x.name)).toEqual(['b.pdf']);
    expect((await listed(await list(w.alice.id, '?status=INACTIVE'))).map((x) => x.name)).toEqual([
      'a.pdf',
    ]);
  });
});

describe('GET /projects/[id]/files/zip', () => {
  it('streams the selected files, project files and attachments, as a zip', async () => {
    const [a, b] = await put(w.alice.id, [pdf('a.pdf', '%PDF-A'), pdf('a.pdf', '%PDF-B')]);
    const att = await attachToR1('r1.pdf');
    const res = await zip(w.alice.id, [a.id, b.id, att.id]);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('.zip');
    const entries = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(entries)).toHaveLength(3);
    expect(Object.keys(entries)).toContain('r1.pdf');
    expect(new Set(Object.values(entries).map((u) => new TextDecoder().decode(u)))).toContain(
      '%PDF-A',
    );
  });

  it('answers 400 without ids, 404 for an unreadable project or nothing selectable', async () => {
    const [a] = await put(w.alice.id, [pdf('a.pdf')]);
    expect((await zip(w.alice.id, [])).status).toBe(400);
    expect((await zip(w.dora.id, [a.id])).status).toBe(404);
    expect((await zip(w.alice.id, ['nope'])).status).toBe(404);
  });

  it('refuses a selection over the file count or byte cap with 413 before streaming', async () => {
    const [a] = await put(w.alice.id, [pdf('a.pdf')]);
    const many = Array.from({ length: MAX_ZIP_FILES + 1 }, (_, i) => `id${i}`);
    let res = await zip(w.alice.id, many);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: 'zip_files' });

    const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: a.id } });
    const meta = parseFileMeta(row.text);
    await prismaOwner.record.update({
      where: { id: a.id },
      data: { text: serializeFileMeta({ ...meta, size: 600 * 1024 * 1024 }) },
    });
    res = await zip(w.alice.id, [a.id]);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: 'zip_bytes' });
  });
});

describe('PATCH /files/[id] and POST /files/[id]/purge', () => {
  it('renames with WRITE, and answers 400 for a bad body and 403 for a reader', async () => {
    const [f] = await put(w.alice.id, [pdf('a.pdf')]);
    let res = await rename(w.alice.id, f.id, { name: 'b.pdf' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { file: { name: string } }).file.name).toBe('b.pdf');
    for (const bad of ['not json', { name: 3 }, { name: 'x'.repeat(256) }, [1]]) {
      expect((await rename(w.alice.id, f.id, bad)).status).toBe(400);
    }
    await readGrant(w.bob.id);
    res = await rename(w.bob.id, f.id, { name: 'c.pdf' });
    expect(res.status).toBe(403);
  });

  it('purges a trashed file (200), refuses an active one (409) and a reader (403)', async () => {
    const [f] = await put(w.alice.id, [pdf('a.pdf')]);
    expect((await purge(w.alice.id, f.id)).status).toBe(409);
    await trash(w.alice.id, f.id);
    await readGrant(w.bob.id);
    expect((await purge(w.bob.id, f.id)).status).toBe(403);
    expect((await purge(w.alice.id, f.id)).status).toBe(200);
    expect((await purge(w.alice.id, f.id)).status).toBe(404);
  });
});
