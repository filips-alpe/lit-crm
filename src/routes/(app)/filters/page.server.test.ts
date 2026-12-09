import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import type { SavedFilterCriterion } from '$lib/records/savedFilters';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { createSavedFilter } from '$lib/server/repos/savedFilters';
import { actions, load } from './+page.server';

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
});
afterEach(() => vi.unstubAllEnvs());

const user = (id: string) => ({ id, isAdmin: false });
const loadEvent = (uid: string, url = '/filters') =>
  ({ url: new URL(url, 'http://localhost'), locals: { user: user(uid) } }) as never;
function postEvent(uid: string, fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/filters'),
    locals: { user: user(uid) },
    request: { formData: async () => body },
  } as never;
}
type Row = {
  id: string;
  name: string;
  status: string;
  version: string;
  criteria: SavedFilterCriterion[];
};
const rows = async (uid: string, url?: string) =>
  ((await runAs(uid, async () => await load(loadEvent(uid, url)))) as unknown as { rows: Row[] })
    .rows;
const act = (name: 'rename' | 'delete' | 'restore', uid: string, f: Record<string, string>) =>
  runAs(uid, () => (actions[name] as (e: never) => Promise<unknown>)(postEvent(uid, f)));

describe('/filters', () => {
  it('lists the summary with labels, and null for a missing or unreadable id', async () => {
    const project = await prismaOwner.project.create({ data: { code: 'Alpha' } });
    await runAs(w.alice.id, () =>
      createSavedFilter({
        name: 'Mixed',
        query: `q=franklin&project=${project.id}&project=00000000-0000-0000-0000-000000000000`,
      }),
    );
    const [row] = await rows(w.alice.id);
    expect(row.name).toBe('Mixed');
    expect(row.criteria).toContainEqual({ kind: 'search', value: 'franklin' });
    const projects = row.criteria.find((c) => c.kind === 'projects');
    expect(projects).toBeDefined();
    const labels = (projects as { labels: Array<string | null> }).labels;
    expect(labels).toHaveLength(2);
    expect(labels).toContain(null);
  });

  it("does not list another user's private filter", async () => {
    await runAs(w.alice.id, () => createSavedFilter({ name: 'Mine', query: 'q=a' }));
    expect(await rows(w.bob.id)).toEqual([]);
    expect((await rows(w.alice.id)).map((r) => r.name)).toEqual(['Mine']);
  });

  it('rename, delete and restore work and the version guard answers 409', async () => {
    await runAs(w.alice.id, () => createSavedFilter({ name: 'Old', query: 'q=a' }));
    const [r0] = await rows(w.alice.id);

    await act('rename', w.alice.id, { id: r0.id, name: 'New', version: r0.version });
    const [r1] = await rows(w.alice.id);
    expect(r1.name).toBe('New');

    const stale = (await act('rename', w.alice.id, {
      id: r0.id,
      name: 'Stale',
      version: r0.version,
    })) as { status: number };
    expect(stale.status).toBe(409);

    const bad = (await act('rename', w.alice.id, {
      id: r1.id,
      name: ' ',
      version: r1.version,
    })) as { status: number; data: { values: { id: string } } };
    expect(bad.status).toBe(400);
    expect(bad.data.values.id).toBe(r1.id);

    await act('delete', w.alice.id, { id: r1.id, version: r1.version });
    expect(await rows(w.alice.id)).toEqual([]);
    const [gone] = await rows(w.alice.id, '/filters?deleted=1');
    expect(gone.status).toBe('INACTIVE');

    await act('restore', w.alice.id, { id: gone.id, version: gone.version });
    expect((await rows(w.alice.id)).map((r) => r.name)).toEqual(['New']);
  });

  it("another user's filter id is a 404 on write", async () => {
    await runAs(w.alice.id, () => createSavedFilter({ name: 'Mine', query: 'q=a' }));
    const [r] = await rows(w.alice.id);
    const res = (await act('delete', w.bob.id, { id: r.id, version: r.version })) as {
      status: number;
    };
    expect([403, 404]).toContain(res.status);
  });
});
