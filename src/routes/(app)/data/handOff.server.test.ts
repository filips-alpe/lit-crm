import { describe, expect, it } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { addType } from '$lib/server/repos/types';
import { createRecord } from '$lib/server/repos/records';
import { listRecordHistory } from '$lib/server/repos/history';
import { recordVersion } from '$lib/recordMerge';
import { actions as newActions } from '../record/+page.server';
import { actions as editActions } from './[id]/+page.server';
import { load as listLoad } from './+page.server';

// LIT-25 hand-off through the routes: a save that sets the owner to someone else redirects to
// the list with a notice naming them (the writer cannot open the record any more).

const ownedLayout = {
  fields: [
    { id: 't', label: 'Title', kind: 'text' as const, writeTo: 'title' },
    { id: 'o', label: 'Owner', kind: 'user' as const, writeTo: 'ownerId' },
    { id: 'f', label: 'Foot note', kind: 'text' as const, writeTo: 'footNote' },
  ],
};

async function makeUser(name: string) {
  return prismaOwner.user.create({
    data: { username: `${name}-${Date.now()}-${Math.random()}`, name },
  });
}

function post(url: string, user: { id: string }, form: Record<string, string>, id?: string) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.set(k, v);
  return {
    url: new URL(url, 'http://localhost'),
    params: id ? { id } : {},
    locals: { user },
    request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
  } as never;
}

async function versionOf(id: string): Promise<string> {
  const row = await prismaOwner.record.findUniqueOrThrow({ where: { id } });
  return recordVersion(row.updatedAt);
}

describe('record hand-off through the routes (LIT-25)', () => {
  it('a new record handed to someone else redirects to the list naming them', async () => {
    const alice = await makeUser('Alice');
    const bob = await makeUser('Bob');
    const type = await addType({ code: 'OWNED_NEW', layout: ownedLayout });

    await expect(
      runAs(alice.id, async () =>
        newActions.save(
          post(`/record?type=${type.id}`, alice, {
            title: 'Private',
            ownerId: bob.id,
            footNote: 'fn',
          }),
        ),
      ),
    ).rejects.toMatchObject({ status: 303, location: `/data?handedTo=${bob.id}` });

    const stored = await prismaOwner.record.findFirstOrThrow({ where: { typeId: type.id } });
    expect(stored).toMatchObject({ title: 'Private', ownerId: bob.id, footNote: 'fn' });
    expect(stored.creatorId).toBe(alice.id);
  });

  it('a new record owned by the writer saves in place, no redirect', async () => {
    const alice = await makeUser('Alice');
    const type = await addType({ code: 'OWNED_SELF', layout: ownedLayout });

    const result = (await runAs(alice.id, async () =>
      newActions.save(post(`/record?type=${type.id}`, alice, { title: 'Mine', ownerId: alice.id })),
    )) as { form: { message?: { saved?: { id: string } } } };

    expect(result.form.message?.saved?.id).toBeTruthy();
    const stored = await prismaOwner.record.findFirstOrThrow({ where: { typeId: type.id } });
    expect(stored.ownerId).toBe(alice.id);
  });

  it('an edit that hands the record off redirects; the new owner sees the change in history', async () => {
    const alice = await makeUser('Alice');
    const bob = await makeUser('Bob');
    const type = await addType({ code: 'OWNED_EDIT', layout: ownedLayout });
    const rec = await runAs(alice.id, async () =>
      createRecord({ typeId: type.id, creatorId: alice.id, title: 'Open' }),
    );

    await expect(
      runAs(alice.id, async () =>
        editActions.save(
          post(
            `/data/${rec.id}`,
            alice,
            { title: 'Open', ownerId: bob.id, _version: await versionOf(rec.id) },
            rec.id,
          ),
        ),
      ),
    ).rejects.toMatchObject({ status: 303, location: `/data?handedTo=${bob.id}` });

    const stored = await prismaOwner.record.findUniqueOrThrow({ where: { id: rec.id } });
    expect(stored.ownerId).toBe(bob.id);
    // Alice no longer reads it; Bob's history names him as the owner it was handed to.
    expect(
      await runAs(alice.id, async () => prisma.record.findUnique({ where: { id: rec.id } })),
    ).toBeNull();
    const page = await runAs(bob.id, () => listRecordHistory(rec.id));
    const handOff = page.entries.find((e) => 'ownerId' in e.refs);
    expect(handOff?.refs.ownerId).toEqual({ kind: 'user', label: 'Bob' });
  });

  it('the list shows the notice with the new owner name, or a generic one for an unknown id', async () => {
    const alice = await makeUser('Alice');
    const bob = await makeUser('Bob');
    const listEvent = (q: string) =>
      ({ url: new URL(`/data${q}`, 'http://localhost'), locals: { user: alice } }) as never;

    const named = (await runAs(alice.id, async () =>
      listLoad(listEvent(`?handedTo=${bob.id}`)),
    )) as {
      handedTo: { name: string | null } | null;
    };
    expect(named.handedTo).toEqual({ name: 'Bob' });

    const unknown = (await runAs(alice.id, async () =>
      listLoad(listEvent('?handedTo=nobody')),
    )) as {
      handedTo: { name: string | null } | null;
    };
    expect(unknown.handedTo).toEqual({ name: null });

    const none = (await runAs(alice.id, async () => listLoad(listEvent('')))) as {
      handedTo: unknown;
    };
    expect(none.handedTo).toBeNull();
  });
});
