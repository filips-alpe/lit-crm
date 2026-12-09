import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { actions } from './+page.server';

// LIT-24: a user edits their own name and phone in /settings.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

function postEvent(user: World['bob'], fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/settings'),
    locals: { user },
    request: { formData: async () => body },
  } as never;
}
type Outcome = {
  status?: number;
  data?: { profile: { errors?: Record<string, string>; values?: unknown } };
  profile?: { ok: boolean };
};
const profile = actions.profile as (e: never) => Promise<Outcome>;
const bobRow = () => prismaOwner.user.findUniqueOrThrow({ where: { id: w.bob.id } });

describe('/settings profile (LIT-24)', () => {
  it('a user saves their own name and phone; username, status and isAdmin are untouched', async () => {
    const res = await runAs(w.bob.id, () =>
      profile(
        postEvent(w.bob, {
          name: ' Bobby ',
          phone: '+371 2111',
          username: 'hijack',
          isAdmin: 'on',
          status: 'INACTIVE',
        }),
      ),
    );
    expect(res).toEqual({ profile: { ok: true } });
    expect(await bobRow()).toMatchObject({
      name: 'Bobby',
      phone: '+371 2111',
      username: 'bob',
      isAdmin: false,
      status: 'ACTIVE',
    });
  });

  it('a blank name is a field error and nothing changes; a blank phone clears it', async () => {
    const bad = await runAs(w.bob.id, () => profile(postEvent(w.bob, { name: ' ', phone: '1' })));
    expect(bad.status).toBe(400);
    expect(bad.data?.profile.errors).toEqual({ name: 'This field is required' });
    expect((await bobRow()).name).toBe('BOB');

    await prismaOwner.user.update({ where: { id: w.bob.id }, data: { phone: '123' } });
    await runAs(w.bob.id, () => profile(postEvent(w.bob, { name: 'Bob', phone: '' })));
    expect((await bobRow()).phone).toBeNull();
  });
});
