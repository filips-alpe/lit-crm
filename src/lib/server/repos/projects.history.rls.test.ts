import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { listProjectHistory, listRecordHistory } from './history';
import {
  createProject,
  deactivateProject,
  purgeProject,
  restoreProject,
  updateProject,
} from './projects';

// Project history (LIT-20): captured by lit_capture_history on lit_project, read only through
// lit_project_history(), with the visibility of the project itself.
//   P  creator alice (from makeWorld, made by the owner: no history); dora reads it by grant
//   bob is an outsider to P; admin sees everything; gone is inactive
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.grant.create({
    data: { userId: w.dora.id, projectId: w.project.id, level: 'READ' },
  });
});
afterEach(() => vi.unstubAllEnvs());

type Row = { tableName: string; action: string; changed: string[] | null; actorId: string | null };
const captured = (entityId: string) =>
  prismaOwner.$queryRaw<Row[]>`SELECT "tableName", action::text, changed, "actorId"
    FROM lit_history WHERE "entityId" = ${entityId} ORDER BY id`;
const door = (uid: string | null, projectId: string) =>
  runAs(uid, () => prisma.$queryRaw<Row[]>`SELECT * FROM lit_project_history(${projectId})`);

/** alice creates project N, edits it, hands it to bob as assignee, deactivates it. */
async function aliceProject() {
  const { id } = await runAs(w.alice.id, () => createProject({ code: 'N' }));
  await runAs(w.alice.id, () => updateProject(id, { description: 'first' }));
  await runAs(w.alice.id, () => updateProject(id, { assigneeId: w.bob.id }));
  await runAs(w.alice.id, () => deactivateProject(id));
  return id;
}

describe('capture', () => {
  it('records app writes with the actor and the changed columns, newest last', async () => {
    const id = await aliceProject();
    expect(await captured(id)).toEqual([
      { tableName: 'lit_project', action: 'INSERT', changed: null, actorId: w.alice.id },
      { tableName: 'lit_project', action: 'UPDATE', changed: ['description'], actorId: w.alice.id },
      { tableName: 'lit_project', action: 'UPDATE', changed: ['assigneeId'], actorId: w.alice.id },
      { tableName: 'lit_project', action: 'UPDATE', changed: ['status'], actorId: w.alice.id },
    ]);
  });

  it('skips a save that changes nothing and writes by the owner (seeds, scripts)', async () => {
    await runAs(w.alice.id, () => updateProject(w.project.id, { code: 'P' }));
    await prismaOwner.project.update({ where: { id: w.project.id }, data: { description: 'x' } });
    expect(await captured(w.project.id)).toEqual([]);
  });

  it('records a purge as DELETE, and the history outlives the project', async () => {
    const id = await aliceProject();
    await runAs(w.bob.id, () => purgeProject(id)); // bob is the assignee now
    const rows = await captured(id);
    expect(rows).toHaveLength(5);
    expect(rows[4]).toMatchObject({ action: 'DELETE', actorId: w.bob.id });
  });
});

describe('lit_project_history door', () => {
  it('shows the history to whoever reads the project now, and to nobody else', async () => {
    await runAs(w.alice.id, () => updateProject(w.project.id, { description: 'd' }));
    const id = await aliceProject();
    expect(await door(w.alice.id, w.project.id)).toHaveLength(1); // creator
    expect(await door(w.dora.id, w.project.id)).toHaveLength(1); // READ grant
    expect(await door(w.admin.id, w.project.id)).toHaveLength(1);
    expect(await door(w.bob.id, w.project.id)).toEqual([]); // outsider
    expect(await door(w.gone.id, w.project.id)).toEqual([]); // inactive
    expect(await door(null, w.project.id)).toEqual([]); // nobody signed in
    expect(await door(w.bob.id, id)).toHaveLength(4); // assignee
    expect(await door(w.dora.id, id)).toEqual([]);
    expect(await door(w.alice.id, 'no-such-project')).toEqual([]);
  });

  it('closes when read access goes, and after a purge only the admin reads it', async () => {
    const id = await aliceProject();
    // only an admin may change the creator: the admin moves it from alice to dora
    await runAs(w.admin.id, () => updateProject(id, { creatorId: w.dora.id }));
    expect(await door(w.alice.id, id)).toEqual([]);
    expect(await door(w.dora.id, id)).toHaveLength(5);
    await runAs(w.dora.id, () => purgeProject(id));
    expect(await door(w.dora.id, id)).toEqual([]);
    expect(await door(w.bob.id, id)).toEqual([]);
    const admin = await door(w.admin.id, id);
    expect(admin.map((r) => r.action)).toEqual([
      'DELETE',
      'UPDATE',
      'UPDATE',
      'UPDATE',
      'UPDATE',
      'INSERT',
    ]);
  });

  it('is executable by lit_app only, and the record door never returns project rows', async () => {
    for (const role of ['lit_gateway', 'public']) {
      const [p] = await prismaOwner.$queryRawUnsafe<{ ok: boolean }[]>(
        `SELECT has_function_privilege('${role}', 'lit_project_history(text,bigint,int)', 'EXECUTE') AS ok`,
      );
      expect({ role, ok: p.ok }).toEqual({ role, ok: false });
    }
    const id = await aliceProject();
    expect((await runAs(w.admin.id, () => listRecordHistory(id))).entries).toEqual([]);
  });
});

describe('project ids are forever', () => {
  it('refuses an app insert of a purged project id, and any id change', async () => {
    const id = await aliceProject();
    await runAs(w.bob.id, () => purgeProject(id));
    await expect(
      runAs(w.alice.id, () =>
        prisma.project.create({
          data: { id, code: 'N2', creatorId: w.alice.id },
          select: { id: true },
        }),
      ),
    ).rejects.toThrow(/Unique constraint failed/); // lit_guard_project_insert: unique_violation
    await expect(
      prismaOwner.project.update({ where: { id: w.project.id }, data: { id: 'renamed' } }),
    ).rejects.toThrow(/cannot be changed/);
  });
});

describe('listProjectHistory', () => {
  it('pages newest first and resolves the assignee and the actor to names', async () => {
    const id = await aliceProject();
    await runAs(w.bob.id, () => restoreProject(id));
    const first = await runAs(w.alice.id, () => listProjectHistory(id, { limit: 2 }));
    expect(first.entries.map((e) => [e.action, e.changed])).toEqual([
      ['UPDATE', ['status']],
      ['UPDATE', ['status']],
    ]);
    expect(first.entries[0]).toMatchObject({
      kind: 'record',
      actorName: 'BOB',
      values: { status: 'ACTIVE' },
    });
    expect(first.nextBefore).toBe(first.entries[1].id);

    const second = await runAs(w.alice.id, () =>
      listProjectHistory(id, { beforeId: first.nextBefore, limit: 2 }),
    );
    expect(second.entries[0]).toMatchObject({
      changed: ['assigneeId'],
      values: {},
      refs: { assigneeId: { kind: 'user', label: 'BOB' } },
    });
    expect(second.entries[1]).toMatchObject({ values: { description: 'first' } });
    expect(second.nextBefore).toBe(second.entries[1].id);

    const last = await runAs(w.alice.id, () =>
      listProjectHistory(id, { beforeId: second.nextBefore, limit: 2 }),
    );
    expect(last.entries.map((e) => e.action)).toEqual(['INSERT']);
    expect(last.nextBefore).toBeNull();
    expect((await runAs(w.dora.id, () => listProjectHistory(id))).entries).toEqual([]);
  });
});
