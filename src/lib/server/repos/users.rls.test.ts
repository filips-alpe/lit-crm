import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import {
  createUser,
  DuplicateUsernameError,
  LastAdminError,
  NotFoundError,
  updateUser,
} from './admin';
import { listRecords, updateRecord } from './records';
import { updateOwnProfile } from './users';

// LIT-24: user management as the app runs it, scoped to a user, row-level security deciding.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
});
afterEach(() => vi.unstubAllEnvs());

const base = { name: 'New', color: '#123456', isAdmin: false } as const;

describe('createUser', () => {
  it('an admin creates a user with name, colour, phone and isAdmin; blanks are trimmed', async () => {
    const u = await runAs(w.admin.id, () =>
      createUser({ ...base, username: ' carol ', name: ' Carol ', phone: ' +371 2000 ' }),
    );
    expect(u).toMatchObject({
      username: 'carol',
      name: 'Carol',
      color: '#123456',
      phone: '+371 2000',
      isAdmin: false,
      status: 'ACTIVE',
    });
    const blank = await runAs(w.admin.id, () =>
      createUser({ ...base, username: 'erin', phone: '  ', isAdmin: true }),
    );
    expect(blank).toMatchObject({ phone: null, isAdmin: true });
  });

  it('refuses a username taken in any case, by an active or an inactive user', async () => {
    await expect(
      runAs(w.admin.id, () => createUser({ ...base, username: 'ALICE' })),
    ).rejects.toBeInstanceOf(DuplicateUsernameError);
    await expect(
      runAs(w.admin.id, () => createUser({ ...base, username: 'Gone' })),
    ).rejects.toBeInstanceOf(DuplicateUsernameError);
  });

  it('a non-admin or nobody is refused as ForbiddenError, and nothing is created', async () => {
    await expect(
      runAs(w.alice.id, () => createUser({ ...base, username: 'sneaky' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runAs(null, () => createUser({ ...base, username: 'sneaky' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prismaOwner.user.count({ where: { username: 'sneaky' } })).toBe(0);
  });
});

describe('updateUser', () => {
  const edit = (over: Partial<Parameters<typeof updateUser>[1]> = {}) => ({
    username: 'bob',
    name: 'Bobby',
    color: '#abcdef',
    phone: '555',
    isAdmin: false,
    status: 'ACTIVE' as const,
    ...over,
  });

  it('an admin edits username, name, phone, colour, status and isAdmin', async () => {
    const u = await runAs(w.admin.id, () =>
      updateUser(w.bob.id, edit({ username: 'robert', status: 'INACTIVE' })),
    );
    expect(u).toMatchObject({
      username: 'robert',
      name: 'Bobby',
      color: '#abcdef',
      phone: '555',
      status: 'INACTIVE',
    });
    // restore, and clear the phone
    const back = await runAs(w.admin.id, () =>
      updateUser(w.bob.id, edit({ username: 'robert', phone: '', isAdmin: true })),
    );
    expect(back).toMatchObject({ status: 'ACTIVE', isAdmin: true, phone: null });
  });

  it('a case change of the own username is fine; another user’s username in any case is not', async () => {
    await runAs(w.admin.id, () => updateUser(w.bob.id, edit({ username: 'Bob' })));
    expect((await prismaOwner.user.findUniqueOrThrow({ where: { id: w.bob.id } })).username).toBe(
      'Bob',
    );
    await expect(
      runAs(w.admin.id, () => updateUser(w.bob.id, edit({ username: 'DORA' }))),
    ).rejects.toBeInstanceOf(DuplicateUsernameError);
  });

  it('a non-admin is refused as ForbiddenError, for another user and for their own access', async () => {
    await expect(runAs(w.alice.id, () => updateUser(w.bob.id, edit()))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      runAs(w.bob.id, () => updateUser(w.bob.id, edit({ isAdmin: true }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      runAs(w.bob.id, () => updateUser(w.bob.id, edit({ username: 'bobby' }))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const bob = await prismaOwner.user.findUniqueOrThrow({ where: { id: w.bob.id } });
    expect(bob).toMatchObject({ username: 'bob', name: 'BOB', isAdmin: false });
  });

  it('an unknown id is NotFoundError', async () => {
    await expect(runAs(w.admin.id, () => updateUser('nope', edit()))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('keeps the last active admin: cannot be disabled or demoted', async () => {
    const self = edit({ username: 'admin', name: 'ADMIN', isAdmin: true });
    await expect(
      runAs(w.admin.id, () => updateUser(w.admin.id, { ...self, status: 'INACTIVE' })),
    ).rejects.toBeInstanceOf(LastAdminError);
    await expect(
      runAs(w.admin.id, () => updateUser(w.admin.id, { ...self, isAdmin: false })),
    ).rejects.toBeInstanceOf(LastAdminError);
    // other fields of the last admin may still change
    await runAs(w.admin.id, () => updateUser(w.admin.id, { ...self, name: 'Root' }));
    expect((await prismaOwner.user.findUniqueOrThrow({ where: { id: w.admin.id } })).name).toBe(
      'Root',
    );
  });

  it('renaming keeps sessions and history: both reference the user id', async () => {
    await runAs(w.alice.id, () => updateRecord(w.r1.id, { title: 'R1 edited' }));
    const before = await prismaOwner.history.count({ where: { actorId: w.alice.id } });
    expect(before).toBeGreaterThan(0);

    await runAs(w.admin.id, () =>
      updateUser(w.alice.id, edit({ username: 'alicia', name: 'Alicia' })),
    );

    // a session holds the id: it still resolves and still sees alice's records
    const listed = await runAs(w.alice.id, () => listRecords());
    expect(listed.rows.map((r) => r.title)).toContain('R1 edited');
    expect(await prismaOwner.history.count({ where: { actorId: w.alice.id } })).toBe(before);
    // the login lookup follows the new username
    const [hit] = await runAs(
      null,
      () => prisma.$queryRaw<{ id: string }[]>`SELECT id FROM lit_resolve_user(${'alicia'})`,
    );
    expect(hit.id).toBe(w.alice.id);
    expect(
      await runAs(null, () => prisma.$queryRaw`SELECT id FROM lit_resolve_user(${'alice'})`),
    ).toEqual([]);
  });

  it('a disabled user leaves the login picker and resolves no more; restore brings them back', async () => {
    const picker = () =>
      runAs(
        null,
        () => prisma.$queryRaw<{ username: string }[]>`SELECT username FROM lit_login_users()`,
      );
    await runAs(w.admin.id, () => updateUser(w.bob.id, edit({ status: 'INACTIVE' })));
    expect((await picker()).map((u) => u.username)).not.toContain('bob');
    expect(
      await runAs(null, () => prisma.$queryRaw`SELECT id FROM lit_resolve_user(${'bob'})`),
    ).toEqual([]);
    // an existing session of the disabled user acts as nobody
    expect((await runAs(w.bob.id, () => listRecords())).rows).toEqual([]);

    await runAs(w.admin.id, () => updateUser(w.bob.id, edit()));
    expect((await picker()).map((u) => u.username)).toContain('bob');
  });
});

describe('updateOwnProfile', () => {
  it('a user edits their own name, phone, colour and avatar; undefined fields are kept', async () => {
    const u = await runAs(w.bob.id, () =>
      updateOwnProfile(w.bob.id, { name: ' Bobby ', phone: '777', color: '#00ff00' }),
    );
    expect(u).toMatchObject({ name: 'Bobby', phone: '777', color: '#00ff00', avatarSeed: null });
    const v = await runAs(w.bob.id, () =>
      updateOwnProfile(w.bob.id, { avatarSeed: 'seed', phone: ' ' }),
    );
    expect(v).toMatchObject({ name: 'Bobby', phone: null, color: '#00ff00', avatarSeed: 'seed' });
  });

  it('cannot edit another user (ForbiddenError)', async () => {
    await expect(
      runAs(w.bob.id, () => updateOwnProfile(w.alice.id, { name: 'hacked' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect((await prismaOwner.user.findUniqueOrThrow({ where: { id: w.alice.id } })).name).toBe(
      'ALICE',
    );
  });
});

describe('phone stays out of the login-facing functions', () => {
  it('lit_login_users and lit_resolve_user return no phone column even when one is set', async () => {
    await prismaOwner.user.update({ where: { id: w.alice.id }, data: { phone: '+371 1234' } });
    const picker = await runAs(
      null,
      () => prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM lit_login_users()`,
    );
    const resolved = await runAs(
      null,
      () => prisma.$queryRaw<Record<string, unknown>[]>`SELECT * FROM lit_resolve_user(${'alice'})`,
    );
    expect(picker.length).toBeGreaterThan(0);
    expect(resolved).toHaveLength(1);
    for (const row of [...picker, ...resolved]) {
      expect(Object.keys(row)).not.toContain('phone');
      expect(Object.values(row)).not.toContain('+371 1234');
    }
    // no definer function a login or gateway caller can run declares a phone result
    const fns = await prismaOwner.$queryRaw<{ name: string }[]>`
      SELECT p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prosecdef
        AND pg_get_function_result(p.oid) ILIKE '%phone%'`;
    expect(fns).toEqual([]);
  });
});
