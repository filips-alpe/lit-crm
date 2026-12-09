import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { actions, load } from './+page.server';
import { actions as loginActions } from '../../login/+page.server';

// LIT-24: the /admin create and edit user actions, and what a disabled user meets at login.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

type U = { id: string; isAdmin: boolean };
function postEvent(user: U, fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return {
    url: new URL('http://localhost/admin'),
    locals: { user },
    request: { formData: async () => body },
  } as never;
}
type Outcome = {
  status?: number;
  data?: { id: string; errors?: Record<string, string>; error?: string; values?: unknown };
  ok?: boolean;
  created?: boolean;
};
const create = actions.create as (e: never) => Promise<Outcome>;
const save = actions.save as (e: never) => Promise<Outcome>;
const asAdmin = <T>(fn: () => Promise<T>) => runAs(w.admin.id, fn);
const fields = (over: Record<string, string> = {}) => ({
  username: 'carol',
  name: 'Carol',
  phone: '+371 2000 0000',
  color: '#3366ff',
  ...over,
});
const byName = (username: string) => prismaOwner.user.findUnique({ where: { username } });

describe('/admin users (LIT-24)', () => {
  it('an admin creates a user and it shows in the list', async () => {
    const res = await asAdmin(() => create(postEvent(w.admin, fields({ isAdmin: 'on' }))));
    expect(res).toEqual({ ok: true, id: 'new', created: true });
    expect(await byName('carol')).toMatchObject({
      name: 'Carol',
      phone: '+371 2000 0000',
      color: '#3366ff',
      isAdmin: true,
      status: 'ACTIVE',
    });
    const data = (await asAdmin(async () =>
      load({ url: new URL('http://localhost/admin'), locals: { user: w.admin } } as never),
    )) as { users: { username: string; phone: string | null }[] };
    expect(data.users.find((u) => u.username === 'carol')?.phone).toBe('+371 2000 0000');
  });

  it('a duplicate username in another case is a field error on username, keeping the typed values', async () => {
    const res = await asAdmin(() => create(postEvent(w.admin, fields({ username: 'ALICE' }))));
    expect(res.status).toBe(409);
    expect(res.data?.id).toBe('new');
    expect(res.data?.errors).toEqual({ username: 'This username is already taken' });
    expect(res.data?.values).toMatchObject({ username: 'ALICE', name: 'Carol' });
    expect(await byName('ALICE')).toBeNull();
  });

  it('invalid fields come back as field errors and nothing is written', async () => {
    const res = await asAdmin(() =>
      create(postEvent(w.admin, fields({ username: 'a b', name: '', color: 'x' }))),
    );
    expect(res.status).toBe(400);
    expect(Object.keys(res.data?.errors ?? {}).sort()).toEqual(['color', 'name', 'username']);
    expect(await prismaOwner.user.count()).toBe(5);
  });

  it('an admin edits username, name, phone, colour and status; renaming keeps the id', async () => {
    const res = await asAdmin(() =>
      save(
        postEvent(w.admin, {
          id: w.bob.id,
          ...fields({ username: 'robert', name: 'Robert', phone: '' }),
          status: 'INACTIVE',
        }),
      ),
    );
    expect(res).toEqual({ ok: true, id: w.bob.id, created: false });
    expect(await prismaOwner.user.findUnique({ where: { id: w.bob.id } })).toMatchObject({
      username: 'robert',
      name: 'Robert',
      phone: null,
      color: '#3366ff',
      status: 'INACTIVE',
    });
  });

  it('the last active admin cannot be demoted from the edit form', async () => {
    const res = await asAdmin(() =>
      save(postEvent(w.admin, { id: w.admin.id, ...fields({ username: 'admin' }) })),
    );
    expect(res.status).toBe(409);
    expect(res.data?.error).toMatch(/active administrator/);
    expect((await byName('admin'))?.isAdmin).toBe(true);
  });

  it('a non-admin is refused with a 403 by both actions and the page', async () => {
    const bob = { id: w.bob.id, isAdmin: false };
    await expect(runAs(w.bob.id, () => create(postEvent(bob, fields())))).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      runAs(w.bob.id, () => save(postEvent(bob, { id: w.bob.id, ...fields(), status: 'ACTIVE' }))),
    ).rejects.toMatchObject({ status: 403 });
    expect(await byName('carol')).toBeNull();
  });

  it('a disabled user is refused at sign-in; restored, they sign in again', async () => {
    const login = loginActions.default as (e: never) => Promise<{ status?: number }>;
    const loginEvent = (username: string) => {
      const body = new FormData();
      body.set('username', username);
      const url = new URL('http://localhost/login');
      return {
        url,
        request: new Request(url, { method: 'POST', body }),
        cookies: { set: vi.fn(), get: vi.fn(), delete: vi.fn() },
        locals: {},
      } as never;
    };
    await asAdmin(() =>
      save(
        postEvent(w.admin, { id: w.bob.id, ...fields({ username: 'bob' }), status: 'INACTIVE' }),
      ),
    );
    const refused = await runAs(null, () => login(loginEvent('bob')));
    expect(refused.status).toBe(401);

    await asAdmin(() =>
      save(postEvent(w.admin, { id: w.bob.id, ...fields({ username: 'bob' }), status: 'ACTIVE' })),
    );
    await expect(runAs(null, () => login(loginEvent('bob')))).rejects.toMatchObject({
      status: 303,
    });
  });
});
