import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { listSavedFilters } from '$lib/server/repos/savedFilters';
import { actions, load } from './+page.server';

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
});
afterEach(() => vi.unstubAllEnvs());

const user = (id: string) => ({ id, isAdmin: false });
function loadEvent(uid: string, url: string) {
  return { url: new URL(url, 'http://localhost'), locals: { user: user(uid) } } as never;
}
function postEvent(uid: string, fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/data'),
    locals: { user: user(uid) },
    request: { formData: async () => body },
  } as never;
}
type Load = { savedFilters: { name: string; query: string }[]; currentQuery: string };
const act = actions.saveFilter as (e: never) => Promise<Record<string, unknown>>;

describe('/data saved filters (LIT-21)', () => {
  it('saveFilter stores the posted query and load lists it with the normalised current query', async () => {
    const res = await runAs(w.alice.id, () =>
      act(postEvent(w.alice.id, { name: 'Franklin', query: 'q=franklin&page=3' })),
    );
    expect(res.savedFilter).toMatchObject({ name: 'Franklin' });

    const data = (await runAs(
      w.alice.id,
      async () => await load(loadEvent(w.alice.id, '/data?q=franklin&page=2')),
    )) as unknown as Load;
    expect(data.savedFilters.map((f) => f.name)).toEqual(['Franklin']);
    expect(data.currentQuery).toBe('q=franklin');
    expect(data.savedFilters[0].query).toBe('q=franklin');
  });

  it('a blank name is a 400 with a name error and keeps what was typed', async () => {
    const res = (await runAs(w.alice.id, () =>
      act(postEvent(w.alice.id, { name: '   ', query: 'q=x' })),
    )) as { status: number; data: { errors: { name: string }; values: { name: string } } };
    expect(res.status).toBe(400);
    expect(res.data.errors.name).toBeTruthy();
    expect(res.data.values.name).toBe('   ');
  });

  it("another user's private saved filter is not in the picker", async () => {
    await runAs(w.alice.id, () => act(postEvent(w.alice.id, { name: 'Mine', query: 'q=a' })));
    const bob = (await runAs(
      w.bob.id,
      async () => await load(loadEvent(w.bob.id, '/data')),
    )) as unknown as Load;
    expect(bob.savedFilters).toEqual([]);
    expect(await runAs(w.bob.id, () => listSavedFilters())).toEqual([]);
  });
});
