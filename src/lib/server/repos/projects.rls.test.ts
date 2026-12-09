import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import {
  createProject,
  deactivateProject,
  DuplicateProjectCodeError,
  getProjectById,
  listProjects,
  ProjectHasRecordsError,
  ProjectNotInactiveError,
  purgeProject,
  restoreProject,
  updateProject,
} from './projects';

// Projects exactly as the app runs them: scoped to a user, row-level security deciding.
//   P  creator alice, R1 linked; dora has a READ grant on it (reader); bob is an outsider
//   Q  creator admin, assignee bob
//   S  creator admin, nobody else
let w: World;
let q: { id: string };
let s: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  q = await prismaOwner.project.create({
    data: { code: 'Q', description: 'Bob runs it', creatorId: w.admin.id, assigneeId: w.bob.id },
  });
  s = await prismaOwner.project.create({ data: { code: 'S', creatorId: w.admin.id } });
  await prismaOwner.grant.create({
    data: { userId: w.dora.id, projectId: w.project.id, level: 'READ' },
  });
});
afterEach(() => vi.unstubAllEnvs());

const codes = (rows: { code: string }[]) => rows.map((r) => r.code);
const status = async (id: string) =>
  (await prismaOwner.project.findUnique({ where: { id }, select: { status: true } }))?.status;

describe('listProjects', () => {
  it('lists only readable projects, with write access and a visible record count', async () => {
    const alice = await runAs(w.alice.id, () => listProjects());
    expect(codes(alice)).toEqual(['P']);
    expect(alice[0]).toMatchObject({
      canWrite: true,
      recordCount: 1,
      creator: { id: w.alice.id, name: 'ALICE' },
      assignee: null,
    });

    const bob = await runAs(w.bob.id, () => listProjects());
    expect(codes(bob)).toEqual(['Q']);
    expect(bob[0]).toMatchObject({ canWrite: true, assignee: { id: w.bob.id } });

    const dora = await runAs(w.dora.id, () => listProjects());
    expect(codes(dora)).toEqual(['P']);
    expect(dora[0].canWrite).toBe(false);

    const admin = await runAs(w.admin.id, () => listProjects());
    expect(codes(admin)).toEqual(['P', 'Q', 'S']);
    expect(admin.every((p) => p.canWrite)).toBe(true);

    expect(await runAs(null, () => listProjects())).toEqual([]);
  });

  it('does not count linked records the user cannot see', async () => {
    await prismaOwner.projectRecord.create({ data: { projectId: q.id, recordId: w.rh.id } });
    await prismaOwner.projectRecord.create({ data: { projectId: q.id, recordId: w.r2.id } });
    // bob reads R2 (his) but not the hidden Rh
    expect((await runAs(w.bob.id, () => getProjectById(q.id)))?.recordCount).toBe(1);
    expect((await runAs(w.admin.id, () => getProjectById(q.id)))?.recordCount).toBe(2);
  });

  it('filters by code and description (contains, case-insensitive) and sorts by code or newest, inactive last', async () => {
    await prismaOwner.project.update({ where: { id: s.id }, data: { status: 'INACTIVE' } });
    const t = await prismaOwner.project.create({
      data: { code: 'T-bob', description: 'another BOB thing', createdAt: new Date('2030-01-01') },
    });
    const asAdmin = <T>(fn: () => Promise<T>) => runAs(w.admin.id, fn);

    expect(codes(await asAdmin(() => listProjects()))).toEqual(['P', 'Q', 'T-bob', 'S']);
    expect(codes(await asAdmin(() => listProjects({ sort: 'newest' })))).toEqual([
      'T-bob',
      'Q',
      'P',
      'S',
    ]);
    expect(codes(await asAdmin(() => listProjects({ code: 't-B' })))).toEqual(['T-bob']);
    expect(codes(await asAdmin(() => listProjects({ description: 'RUNS' })))).toEqual(['Q']);
    expect(codes(await asAdmin(() => listProjects({ description: 'bob' })))).toEqual([
      'Q',
      'T-bob',
    ]);
    expect(await asAdmin(() => getProjectById(t.id))).toMatchObject({ code: 'T-bob' });
  });

  it('getProjectById returns null for a project the user cannot read', async () => {
    expect(await runAs(w.bob.id, () => getProjectById(w.project.id))).toBeNull();
    expect(await runAs(w.dora.id, () => getProjectById(w.project.id))).toMatchObject({
      code: 'P',
      canWrite: false,
    });
  });
});

describe('createProject', () => {
  it('sets the creator from the session', async () => {
    const { id } = await runAs(w.bob.id, () =>
      createProject({ code: ' new ', description: ' d ', color: '#ff0000', assigneeId: w.dora.id }),
    );
    expect(await prismaOwner.project.findUnique({ where: { id } })).toMatchObject({
      code: 'new',
      description: 'd',
      color: '#ff0000',
      creatorId: w.bob.id,
      assigneeId: w.dora.id,
      status: 'ACTIVE',
    });
  });

  it('refuses a duplicate code with a typed error, even when the other project is hidden', async () => {
    await expect(runAs(w.alice.id, () => createProject({ code: 'P' }))).rejects.toBeInstanceOf(
      DuplicateProjectCodeError,
    );
    // S is invisible to bob
    await expect(runAs(w.bob.id, () => createProject({ code: 'S' }))).rejects.toMatchObject({
      name: 'DuplicateProjectCodeError',
      code: 'S',
    });
  });

  it('lets only an admin name another creator', async () => {
    await expect(
      runAs(w.bob.id, () => createProject({ code: 'X', creatorId: w.alice.id })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const { id } = await runAs(w.admin.id, () =>
      createProject({ code: 'X', creatorId: w.alice.id }),
    );
    expect((await prismaOwner.project.findUnique({ where: { id } }))?.creatorId).toBe(w.alice.id);
  });

  it('refuses nobody', async () => {
    await expect(runAs(null, () => createProject({ code: 'X' }))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('updateProject', () => {
  it('lets the creator, the assignee and an admin edit', async () => {
    await runAs(w.alice.id, () => updateProject(w.project.id, { description: 'by alice' }));
    await runAs(w.bob.id, () => updateProject(q.id, { color: '#00ff00' }));
    await runAs(w.admin.id, () => updateProject(s.id, { code: 'S2' }));
    expect(
      (await prismaOwner.project.findUnique({ where: { id: w.project.id } }))?.description,
    ).toBe('by alice');
    expect((await prismaOwner.project.findUnique({ where: { id: q.id } }))?.color).toBe('#00ff00');
    expect((await prismaOwner.project.findUnique({ where: { id: s.id } }))?.code).toBe('S2');
  });

  it('refuses a reader and an outsider with ForbiddenError', async () => {
    await expect(
      runAs(w.dora.id, () => updateProject(w.project.id, { description: 'x' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runAs(w.bob.id, () => updateProject(w.project.id, { description: 'x' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runAs(w.bob.id, () => updateProject('missing', { code: 'x' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('lets an assignee hand the project to someone else, losing sight of it', async () => {
    await runAs(w.bob.id, () => updateProject(q.id, { assigneeId: w.dora.id }));
    expect((await prismaOwner.project.findUnique({ where: { id: q.id } }))?.assigneeId).toBe(
      w.dora.id,
    );
    expect(await runAs(w.bob.id, () => getProjectById(q.id))).toBeNull();
  });

  it('lets only an admin change the creator', async () => {
    await expect(
      runAs(w.alice.id, () => updateProject(w.project.id, { creatorId: w.bob.id })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await runAs(w.admin.id, () => updateProject(w.project.id, { creatorId: w.bob.id }));
    expect((await prismaOwner.project.findUnique({ where: { id: w.project.id } }))?.creatorId).toBe(
      w.bob.id,
    );
  });

  it('refuses a duplicate code with a typed error', async () => {
    await expect(
      runAs(w.alice.id, () => updateProject(w.project.id, { code: 'S' })),
    ).rejects.toBeInstanceOf(DuplicateProjectCodeError);
  });
});

describe('deactivate and restore', () => {
  it('are writes: the creator may, a reader and an outsider may not', async () => {
    await runAs(w.alice.id, () => deactivateProject(w.project.id));
    expect(await status(w.project.id)).toBe('INACTIVE');
    // still listed for its readers
    expect(codes(await runAs(w.dora.id, () => listProjects()))).toEqual(['P']);
    await expect(runAs(w.dora.id, () => restoreProject(w.project.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(runAs(w.bob.id, () => restoreProject(w.project.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await runAs(w.alice.id, () => restoreProject(w.project.id));
    expect(await status(w.project.id)).toBe('ACTIVE');
    await runAs(w.bob.id, () => deactivateProject(q.id));
    expect(await status(q.id)).toBe('INACTIVE');
  });
});

describe('purgeProject', () => {
  it('refuses an ACTIVE project', async () => {
    await expect(runAs(w.admin.id, () => purgeProject(s.id))).rejects.toBeInstanceOf(
      ProjectNotInactiveError,
    );
    expect(await status(s.id)).toBe('ACTIVE');
  });

  it('refuses while records are linked, giving only a count', async () => {
    await prismaOwner.project.update({ where: { id: w.project.id }, data: { status: 'INACTIVE' } });
    const err = await runAs(w.alice.id, () => purgeProject(w.project.id)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProjectHasRecordsError);
    expect((err as ProjectHasRecordsError).count).toBe(1);
    expect(await status(w.project.id)).toBe('INACTIVE');
  });

  it('counts links the user cannot see', async () => {
    // Rh is hidden: bob cannot read it, yet its link to Q blocks his purge
    await prismaOwner.projectRecord.create({ data: { projectId: q.id, recordId: w.rh.id } });
    await prismaOwner.projectRecord.create({ data: { projectId: q.id, recordId: w.r2.id } });
    await prismaOwner.project.update({ where: { id: q.id }, data: { status: 'INACTIVE' } });
    expect((await runAs(w.bob.id, () => getProjectById(q.id)))?.recordCount).toBe(1);
    await expect(runAs(w.bob.id, () => purgeProject(q.id))).rejects.toMatchObject({
      name: 'ProjectHasRecordsError',
      count: 2,
    });
  });

  it('deletes an INACTIVE unlinked project for a writer', async () => {
    await runAs(w.bob.id, () => deactivateProject(q.id));
    await runAs(w.bob.id, () => purgeProject(q.id));
    expect(await status(q.id)).toBeUndefined();
  });

  it('refuses a reader and an outsider with ForbiddenError, without revealing links', async () => {
    await prismaOwner.project.update({ where: { id: w.project.id }, data: { status: 'INACTIVE' } });
    await prismaOwner.project.update({ where: { id: s.id }, data: { status: 'INACTIVE' } });
    await expect(runAs(w.dora.id, () => purgeProject(w.project.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(runAs(w.bob.id, () => purgeProject(w.project.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(runAs(w.bob.id, () => purgeProject(s.id))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(runAs(w.bob.id, () => purgeProject('missing'))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(await status(s.id)).toBe('INACTIVE');
  });

  it('link count helper: lit_app only, pinned search_path, NULL for non-writers', async () => {
    const [f] = await prismaOwner.$queryRaw<
      { secdef: boolean; cfg: string[]; app: boolean; gw: boolean; pub: boolean }[]
    >`SELECT p.prosecdef AS secdef, p.proconfig AS cfg,
             has_function_privilege('lit_app', p.oid, 'EXECUTE') AS app,
             has_function_privilege('lit_gateway', p.oid, 'EXECUTE') AS gw,
             has_function_privilege('public', p.oid, 'EXECUTE') AS pub
      FROM pg_proc p WHERE p.oid = 'public.lit_project_link_count(text)'::regprocedure`;
    expect(f).toEqual({
      secdef: true,
      cfg: ['search_path=pg_catalog, public, pg_temp'],
      app: true,
      gw: false,
      pub: false,
    });
  });
});
