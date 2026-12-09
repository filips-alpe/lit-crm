import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { actions as listActions, load as listLoad } from './+page.server';
import { actions as newActions, load as newLoad } from './new/+page.server';
import { actions as idActions, load as idLoad } from './[id]/+page.server';
import { GET as historyGet } from './[id]/history/+server';

// The /projects routes as the hooks run them: inside runAs(user), locals.user the user row.
//   P  creator alice, R1 linked; dora has a READ grant; bob is an outsider
//   Q  creator admin, assignee bob
let w: World;
let q: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  q = await prismaOwner.project.create({
    data: { code: 'Q', description: 'Bob runs it', creatorId: w.admin.id, assigneeId: w.bob.id },
  });
  await prismaOwner.grant.create({
    data: { userId: w.dora.id, projectId: w.project.id, level: 'READ' },
  });
});
afterEach(() => vi.unstubAllEnvs());

type U = { id: string; isAdmin: boolean };
const ev = (
  user: U | null,
  opts: { id?: string; path?: string; form?: Record<string, string> },
) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(opts.form ?? {})) fd.set(k, v);
  const url = new URL(opts.path ?? `/projects/${opts.id ?? ''}`, 'http://localhost');
  return {
    url,
    params: { id: opts.id ?? '' },
    locals: user ? { user } : {},
    request: new Request(url, { method: 'POST', body: fd }),
  } as never;
};
const as = <T>(u: U, fn: () => T | Promise<T>) => runAs(u.id, async () => await fn());
const statusOf = async (id: string) =>
  (await prismaOwner.project.findUniqueOrThrow({ where: { id } })).status;
type ListData = { rows: { code: string; canWrite: boolean }[] };
const list = (u: U, path = '/projects') =>
  as(u, () => listLoad(ev(u, { path })) as Promise<ListData>);

describe('/projects list', () => {
  it('shows only readable projects, writability per row', async () => {
    const codes = async (u: U) => (await list(u)).rows.map((r) => `${r.code}:${r.canWrite}`);
    expect(await codes(w.admin)).toEqual(['P:true', 'Q:true']);
    expect(await codes(w.bob)).toEqual(['Q:true']);
    expect(await codes(w.dora)).toEqual(['P:false']);
  });

  it('filters by code and description from the URL and sorts newest first', async () => {
    expect((await list(w.admin, '/projects?description=bob')).rows.map((r) => r.code)).toEqual([
      'Q',
    ]);
    expect((await list(w.admin, '/projects?code=p')).rows.map((r) => r.code)).toEqual(['P']);
    expect((await list(w.admin, '/projects?sort=newest')).rows.map((r) => r.code)).toEqual([
      'Q',
      'P',
    ]);
  });

  it('redirects guests to login', async () => {
    await expect(listLoad(ev(null, { path: '/projects' }))).rejects.toMatchObject({
      location: '/login?redirectTo=%2Fprojects',
    });
  });

  it('deactivates and restores in one click each', async () => {
    const form = { id: q.id };
    expect(await as(w.bob, () => listActions.deactivate(ev(w.bob, { form })))).toEqual({
      changed: q.id,
    });
    expect(await statusOf(q.id)).toBe('INACTIVE');
    await as(w.bob, () => listActions.restore(ev(w.bob, { form })));
    expect(await statusOf(q.id)).toBe('ACTIVE');
  });

  it('a refused status change is a 403, not a 500', async () => {
    const r = await as(w.dora, () =>
      listActions.deactivate(ev(w.dora, { form: { id: w.project.id } })),
    );
    expect(r).toMatchObject({ status: 403 });
    expect(await statusOf(w.project.id)).toBe('ACTIVE');
  });
});

describe('/projects/new', () => {
  it('creates with the session user as creator and opens the project', async () => {
    const form = { code: 'NEW', description: 'x', color: '#112233', assigneeId: w.dora.id };
    const err = await as(w.bob, () => newActions.save(ev(w.bob, { form }))).catch((e) => e);
    const row = await prismaOwner.project.findUniqueOrThrow({ where: { code: 'NEW' } });
    expect(err).toMatchObject({ status: 303, location: `/projects/${row.id}` });
    expect(row).toMatchObject({ creatorId: w.bob.id, assigneeId: w.dora.id, color: '#112233' });
  });

  it('ignores a creator sent by a non-admin; an admin may name one', async () => {
    await as(w.bob, () =>
      newActions.save(ev(w.bob, { form: { code: 'B1', creatorId: w.alice.id } })),
    ).catch(() => null);
    expect((await prismaOwner.project.findUniqueOrThrow({ where: { code: 'B1' } })).creatorId).toBe(
      w.bob.id,
    );
    await as(w.admin, () =>
      newActions.save(ev(w.admin, { form: { code: 'A1', creatorId: w.alice.id } })),
    ).catch(() => null);
    expect((await prismaOwner.project.findUniqueOrThrow({ where: { code: 'A1' } })).creatorId).toBe(
      w.alice.id,
    );
  });

  it('a duplicate code is a field error on code, even against a hidden project', async () => {
    const r = await as(w.bob, () => newActions.save(ev(w.bob, { form: { code: 'P' } })));
    expect(r).toMatchObject({
      status: 400,
      data: { errors: { code: expect.stringContaining('P') } },
    });
  });

  it('a blank code is a field error', async () => {
    const r = await as(w.bob, () => newActions.save(ev(w.bob, { form: { code: ' ' } })));
    expect(r).toMatchObject({ status: 400, data: { errors: { code: expect.any(String) } } });
  });

  it('load offers users and starts with the session user as creator', async () => {
    const data = (await as(w.bob, () => newLoad(ev(w.bob, { path: '/projects/new' })))) as {
      values: { creatorId: string };
      users: { id: string }[];
    };
    expect(data.values.creatorId).toBe(w.bob.id);
    expect(data.users.map((u) => u.id)).toContain(w.alice.id);
  });
});

describe('/projects/[id]', () => {
  type Detail = {
    project: { canWrite: boolean };
    users: unknown[];
    history: { entries: unknown[] };
  };
  const detail = (u: U, id: string) => as(u, () => idLoad(ev(u, { id })) as Promise<Detail>);

  it('a reader sees it read-only with its history; an outsider gets 404', async () => {
    const d = await detail(w.dora, w.project.id);
    expect(d.project.canWrite).toBe(false);
    expect(d.users).toEqual([]);
    await expect(detail(w.bob, w.project.id)).rejects.toMatchObject({ status: 404 });
  });

  it('save edits the project and the change shows in its history', async () => {
    const form = { code: 'P2', description: 'renamed', color: '#00ff00', assigneeId: '' };
    expect(
      await as(w.alice, () => idActions.save(ev(w.alice, { id: w.project.id, form }))),
    ).toEqual({ saved: true });
    expect(
      await prismaOwner.project.findUniqueOrThrow({ where: { id: w.project.id } }),
    ).toMatchObject({ code: 'P2', description: 'renamed', color: '#00ff00' });
    const d = await detail(w.alice, w.project.id);
    expect(d.history.entries.length).toBeGreaterThan(0);
  });

  it('save by someone who may not write is a 403', async () => {
    const r = await as(w.dora, () =>
      idActions.save(ev(w.dora, { id: w.project.id, form: { code: 'X', color: '#000000' } })),
    );
    expect(r).toMatchObject({ status: 403 });
  });

  it('an assignee handing the project away goes back to the list', async () => {
    const form = { code: 'Q', color: '#000000', assigneeId: w.alice.id };
    await expect(
      as(w.bob, () => idActions.save(ev(w.bob, { id: q.id, form }))),
    ).rejects.toMatchObject({ status: 303, location: '/projects' });
  });

  it('purge refuses an active project, then a linked one, then deletes', async () => {
    const purge = (id: string) => as(w.alice, () => idActions.purge(ev(w.alice, { id })));
    expect(await purge(w.project.id)).toMatchObject({ status: 409 });
    await as(w.alice, () => idActions.deactivate(ev(w.alice, { id: w.project.id })));
    expect(await purge(w.project.id)).toMatchObject({
      status: 409,
      data: { error: expect.stringContaining('1') },
    });
    await prismaOwner.projectRecord.deleteMany({ where: { projectId: w.project.id } });
    await expect(purge(w.project.id)).rejects.toMatchObject({ status: 303, location: '/projects' });
    expect(await prismaOwner.project.findUnique({ where: { id: w.project.id } })).toBeNull();
  });

  it('history endpoint pages under the same visibility', async () => {
    const get = (u: U | null, id: string, before?: string) =>
      as(u ?? w.bob, () =>
        historyGet({
          params: { id },
          url: new URL(
            `http://localhost/projects/${id}/history${before ? `?before=${before}` : ''}`,
          ),
          locals: u ? { user: u } : {},
        } as never),
      );
    expect((await get(null, q.id)).status).toBe(401);
    expect((await get(w.bob, q.id, 'x')).status).toBe(400);
    // prismaOwner writes carry no actor, so make a real edit to get a history row.
    await as(w.bob, () =>
      idActions.save(
        ev(w.bob, {
          id: q.id,
          form: { code: 'Q', description: 'edited', color: '#000000', assigneeId: w.bob.id },
        }),
      ),
    );
    const page = (await (await get(w.bob, q.id)).json()) as { entries: unknown[] };
    expect(page.entries.length).toBeGreaterThan(0);
  });
});
