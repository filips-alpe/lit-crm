import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { actions, load } from './+page.server';

// LIT-26: the /data bulk form actions answer { ok, failed } per record.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

interface Bulk {
  op: string;
  ok: string[];
  failed: { id: string; reason: string }[];
  created: { sourceId: string; id: string }[];
}
type Outcome = { status?: number; data?: { bulk: { error: string } }; bulk?: Bulk };

function post(uid: string, fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/data'),
    locals: { user: { id: uid, isAdmin: false } },
    request: { formData: async () => body },
  } as never;
}
const call = (name: string) => actions[name] as (e: never) => Promise<Outcome>;
const titleOf = async (id: string) =>
  (await prismaOwner.record.findUniqueOrThrow({ where: { id } })).title;

describe('/data bulk actions (LIT-26)', () => {
  it('edits a field and reports the record the user may not write as failed', async () => {
    const res = await runAs(w.dora.id, () =>
      call('bulkField')(
        post(w.dora.id, {
          ids: JSON.stringify([w.r2.id]),
          fieldId: 'title',
          mode: 'append',
          value: '!',
          find: '',
        }),
      ),
    );
    expect(res.bulk?.ok).toEqual([]);
    expect(res.bulk?.failed).toEqual([{ id: w.r2.id, reason: 'forbidden' }]);
    expect(await titleOf(w.r2.id)).toBe('R2');

    const ok = await runAs(w.alice.id, () =>
      call('bulkField')(
        post(w.alice.id, {
          ids: JSON.stringify([w.r1.id]),
          fieldId: 'title',
          mode: 'append',
          value: '!',
        }),
      ),
    );
    expect(ok.bulk?.ok).toEqual([w.r1.id]);
    expect(await titleOf(w.r1.id)).toBe('R1!');
  });

  it('deactivates, restores and duplicates', async () => {
    const ids = JSON.stringify([w.r1.id]);
    const off = await runAs(w.alice.id, () => call('bulkDeactivate')(post(w.alice.id, { ids })));
    expect(off.bulk?.ok).toEqual([w.r1.id]);
    const on = await runAs(w.alice.id, () => call('bulkRestore')(post(w.alice.id, { ids })));
    expect(on.bulk?.ok).toEqual([w.r1.id]);
    const dup = await runAs(w.alice.id, () => call('bulkDuplicate')(post(w.alice.id, { ids })));
    expect(dup.bulk?.created).toHaveLength(1);
    expect(dup.bulk?.created[0].sourceId).toBe(w.r1.id);
  });

  it('refuses an empty or malformed selection and a bad mode with 400', async () => {
    const empty = await runAs(w.alice.id, () =>
      call('bulkDeactivate')(post(w.alice.id, { ids: '[]' })),
    );
    expect(empty.status).toBe(400);
    const junk = await runAs(w.alice.id, () =>
      call('bulkDeactivate')(post(w.alice.id, { ids: 'nope' })),
    );
    expect(junk.status).toBe(400);
    const mode = await runAs(w.alice.id, () =>
      call('bulkField')(
        post(w.alice.id, { ids: JSON.stringify([w.r1.id]), fieldId: 'title', mode: 'x' }),
      ),
    );
    expect(mode.status).toBe(400);
    expect(await titleOf(w.r1.id)).toBe('R1');
  });

  it('the list load offers the text fields of the single type shown, none for a mixed list', async () => {
    const single = (await runAs(w.alice.id, async () =>
      load({
        url: new URL(`http://localhost/data?type=${w.type.id}`),
        locals: { user: { id: w.alice.id, isAdmin: false } },
      } as never),
    )) as unknown as { bulk: { fields: { id: string }[] } };
    expect(single.bulk.fields.map((f) => f.id)).toContain('title');
    const mixed = (await runAs(w.alice.id, async () =>
      load({
        url: new URL('http://localhost/data'),
        locals: { user: { id: w.alice.id, isAdmin: false } },
      } as never),
    )) as unknown as { bulk: { fields: unknown[] } };
    expect(mixed.bulk.fields).toEqual([]);
  });
});
