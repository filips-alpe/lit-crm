import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import type { ResolvedSelection } from '$lib/records/selection';
import { GET } from './+server';

// LIT-26 "select all N matching" under RLS (see makeWorld): alice reads R1 and not her
// admin-only Rh; bob reads R2 and RO (created by bob; its ownerId alice is a plain field
// and gives her nothing).
vi.mock('$lib/records/selection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('$lib/records/selection')>()),
  BULK_SELECT_CAP: 2,
}));

let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.record.create({
    data: { typeId: w.type.id, creatorId: w.bob.id, ownerId: w.alice.id, title: 'RO' },
  });
});
afterEach(() => vi.unstubAllEnvs());

const resolve = (uid: string | null, search = '') =>
  runAs(uid ?? w.alice.id, async () =>
    GET({
      url: new URL(`/data/select${search}`, 'http://localhost'),
      locals: { user: uid ? { id: uid } : null },
    } as never),
  );

const idsOf = async (titles: string[]) =>
  (await prismaOwner.record.findMany({ where: { title: { in: titles } } })).map((r) => r.id);

describe('/data/select', () => {
  it('answers 401 JSON when signed out', async () => {
    const res = await resolve(null);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it('resolves only records the user can read: hidden ones are absent, ownerId gives nothing', async () => {
    const alice = (await (await resolve(w.alice.id)).json()) as ResolvedSelection;
    const [r1, rh] = await idsOf(['R1', 'Rh']);
    expect(alice.ids).toContain(r1);
    expect(alice.ids).not.toContain(rh);
    expect(alice.total).toBe(alice.ids.length);
    expect(alice.truncated).toBe(false);

    const bob = (await (await resolve(w.bob.id)).json()) as ResolvedSelection;
    const [ro] = await idsOf(['RO']);
    expect(bob.ids).toContain(ro);
    expect(alice.ids).not.toContain(ro);
  });

  it('applies the list filters and reports the cap when more records match', async () => {
    const bob = (await (await resolve(w.bob.id)).json()) as ResolvedSelection;
    expect(bob.total).toBeGreaterThanOrEqual(2);
    const all = (await (await resolve(w.admin.id)).json()) as ResolvedSelection;
    expect(all.cap).toBe(2);
    expect(all.ids).toHaveLength(2);
    expect(all.truncated).toBe(all.total > 2);
    expect(all.total).toBeGreaterThan(2);

    const [ro] = await idsOf(['RO']);
    const filtered = (await (await resolve(w.bob.id, '?q=RO')).json()) as ResolvedSelection;
    expect(filtered.ids).toEqual([ro]);
    expect(filtered.truncated).toBe(false);
  });
});
