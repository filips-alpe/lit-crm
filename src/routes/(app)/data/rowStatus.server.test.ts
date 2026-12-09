import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { recordVersion } from '$lib/recordMerge';
import { actions, load } from './+page.server';

// LIT-23 #1: Deactivate / Restore straight from a /data list row.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

const user = (id: string) => ({ id, isAdmin: false });
function postEvent(uid: string, fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/data?q=R&page=1'),
    locals: { user: user(uid) },
    request: { formData: async () => body },
  } as never;
}
type Outcome = {
  status?: number;
  data?: { rowStatus: { id: string; error: string } };
  rowStatus?: { id: string; status: string; version: string };
};
const deactivate = actions.deactivate as (e: never) => Promise<Outcome>;
const restore = actions.restore as (e: never) => Promise<Outcome>;

const statusOf = async (id: string) =>
  (await prismaOwner.record.findUniqueOrThrow({ where: { id } })).status;
const versionOf = async (id: string) =>
  recordVersion((await prismaOwner.record.findUniqueOrThrow({ where: { id } })).updatedAt);

describe('/data row Deactivate / Restore (LIT-23)', () => {
  it('a writer deactivates a row, then restores it, each guarded by the version the list showed', async () => {
    const res = await runAs(w.alice.id, () =>
      deactivate(postEvent(w.alice.id, { id: w.r1.id, version: recordVersion(w.r1.updatedAt) })),
    );
    expect(res.rowStatus).toMatchObject({ id: w.r1.id, status: 'INACTIVE' });
    expect(await statusOf(w.r1.id)).toBe('INACTIVE');
    expect(res.rowStatus?.version).toBe(await versionOf(w.r1.id));

    const back = await runAs(w.alice.id, () =>
      restore(postEvent(w.alice.id, { id: w.r1.id, version: res.rowStatus?.version ?? '' })),
    );
    expect(back.rowStatus).toMatchObject({ id: w.r1.id, status: 'ACTIVE' });
    expect(await statusOf(w.r1.id)).toBe('ACTIVE');
  });

  it('the list load reports canWrite per row and the version the action expects', async () => {
    const data = (await runAs(w.dora.id, async () =>
      load({
        url: new URL('http://localhost/data'),
        locals: { user: user(w.dora.id) },
      } as never),
    )) as unknown as { rows: { id: string; canWrite: boolean; updatedAt: Date }[] };
    const r2 = data.rows.find((r) => r.id === w.r2.id);
    expect(r2?.canWrite).toBe(false);
    expect(recordVersion(new Date(r2?.updatedAt ?? 0))).toBe(recordVersion(w.r2.updatedAt));
  });

  it('a stale version is refused as a conflict and the row is left as it is', async () => {
    await prismaOwner.record.update({ where: { id: w.r1.id }, data: { title: 'edited' } });
    const res = await runAs(w.alice.id, () =>
      deactivate(postEvent(w.alice.id, { id: w.r1.id, version: recordVersion(w.r1.updatedAt) })),
    );
    expect(res.status).toBe(409);
    expect(res.data?.rowStatus).toEqual({ id: w.r1.id, error: 'conflict' });
    expect(await statusOf(w.r1.id)).toBe('ACTIVE');
  });

  it('a reader without WRITE is refused (403) and the row stays active', async () => {
    const res = await runAs(w.dora.id, () =>
      deactivate(postEvent(w.dora.id, { id: w.r2.id, version: recordVersion(w.r2.updatedAt) })),
    );
    expect(res.status).toBe(403);
    expect(res.data?.rowStatus).toEqual({ id: w.r2.id, error: 'forbidden' });
    expect(await statusOf(w.r2.id)).toBe('ACTIVE');
  });

  it('a request without id or version is a 400 and changes nothing', async () => {
    const res = await runAs(w.alice.id, () => deactivate(postEvent(w.alice.id, { id: w.r1.id })));
    expect(res.status).toBe(400);
    expect(await statusOf(w.r1.id)).toBe('ACTIVE');
  });
});
