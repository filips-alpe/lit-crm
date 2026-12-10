import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { deactivateRecord, purgeRecord, restoreRecord, updateRecord } from './records';

// "ownerId" is a plain data field (owner decision 2026-12-10, reverting LIT-25): it gives no
// access and takes none away. RO and its twin RN are the same record, except RO has ownerId.
//   both created by alice, assigned to dora, in project P (alice's), mention R1;
//   eve has a WRITE grant on each, fay a READ grant on the whole type, admin is admin
//   bob owns RO but is none of creator, assignee or grantee: he gets nothing from it
let w: World;
let eve: { id: string };
let fay: { id: string };
let ro: { id: string };
let rn: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  eve = await prismaOwner.user.create({ data: { username: 'eve', name: 'EVE' } });
  fay = await prismaOwner.user.create({ data: { username: 'fay', name: 'FAY' } });
  await prismaOwner.grant.create({ data: { userId: fay.id, typeId: w.type.id, level: 'READ' } });
  const make = async (title: string, ownerId: string | null) => {
    const r = await prismaOwner.record.create({
      data: {
        typeId: w.type.id,
        title,
        creatorId: w.alice.id,
        assigneeId: w.dora.id,
        ownerId,
        sum: 77,
      },
    });
    await prismaOwner.projectRecord.create({ data: { projectId: w.project.id, recordId: r.id } });
    await prismaOwner.recordMention.create({
      data: { sourceId: r.id, entityId: w.r1.id, start: 0, end: 2 },
    });
    await prismaOwner.grant.create({ data: { userId: eve.id, recordId: r.id, level: 'WRITE' } });
    return r;
  };
  ro = await make('RO', w.bob.id);
  rn = await make('RN', null);
});
afterEach(() => vi.unstubAllEnvs());

const everyone = () => [w.alice.id, w.bob.id, w.dora.id, eve.id, fay.id, w.admin.id];
const visible = (uid: string | null) =>
  runAs(uid, async () =>
    (await prisma.record.findMany({ select: { id: true } })).map((r) => r.id).sort(),
  );
const amounts = (uid: string) =>
  runAs(
    uid,
    () => prisma.$queryRaw<{ recordId: string }[]>`SELECT "recordId" FROM lit_record_amount`,
  ).then((rows) => rows.map((r) => r.recordId));
const gatewaySees = async (uid: string) => {
  const [, , rows] = await prismaOwner.$transaction([
    prismaOwner.$executeRaw`SELECT set_config('app.user_id', ${uid}, true)`,
    prismaOwner.$executeRawUnsafe('SET LOCAL ROLE lit_gateway'),
    prismaOwner.$queryRaw<{ id: string }[]>`SELECT id FROM lit_record`,
  ]);
  return rows.map((r) => r.id);
};

describe('ownerId changes nothing about visibility', () => {
  it('RO is visible exactly where its unowned twin is: creator, assignee, grantees, admin', async () => {
    for (const uid of everyone()) {
      const seen = await visible(uid);
      expect(seen.includes(ro.id), uid).toBe(seen.includes(rn.id));
    }
    for (const uid of [w.alice.id, w.dora.id, eve.id, fay.id, w.admin.id]) {
      expect(await visible(uid)).toContain(ro.id);
    }
    expect(await visible(null)).toEqual([]);
  });

  it('the owner gets nothing from it', async () => {
    expect(await visible(w.bob.id)).not.toContain(ro.id);
    expect(await amounts(w.bob.id)).not.toContain(ro.id);
  });

  it('the gateway sees it like its twin', async () => {
    for (const uid of everyone()) {
      const seen = await gatewaySees(uid);
      expect(seen.includes(ro.id), uid).toBe(seen.includes(rn.id));
    }
  });

  it('the amounts view treats it like its twin', async () => {
    for (const uid of everyone()) {
      const seen = await amounts(uid);
      expect(seen.includes(ro.id), uid).toBe(seen.includes(rn.id));
    }
  });

  it('a hidden owned record is the admin’s alone, like any hidden record', async () => {
    await prismaOwner.record.update({ where: { id: ro.id }, data: { hidden: true } });
    expect(await visible(w.admin.id)).toContain(ro.id);
    for (const uid of [w.alice.id, w.bob.id, w.dora.id, eve.id, fay.id]) {
      expect(await visible(uid)).not.toContain(ro.id);
    }
  });
});

describe('ownerId changes nothing about writing', () => {
  it('the creator edits, deactivates, restores and purges it', async () => {
    const edited = await runAs(w.alice.id, () => updateRecord(ro.id, { title: 'RO2' }));
    expect(edited.title).toBe('RO2');
    expect(edited.sum).toBe(77);
    await runAs(w.alice.id, () => deactivateRecord(ro.id));
    await runAs(w.alice.id, () => restoreRecord(ro.id));
    await runAs(w.alice.id, () => deactivateRecord(ro.id));
    await runAs(w.alice.id, () => purgeRecord(ro.id));
    expect(await prismaOwner.record.findUnique({ where: { id: ro.id } })).toBeNull();
  });

  it('the WRITE grantee and the admin edit it; the owner and a READ grantee cannot', async () => {
    for (const uid of [eve.id, w.admin.id]) {
      const out = await runAs(uid, () => updateRecord(ro.id, { title: `by ${uid}` }));
      expect(out.title).toBe(`by ${uid}`);
    }
    for (const uid of [w.bob.id, fay.id]) {
      await expect(runAs(uid, () => updateRecord(ro.id, { title: 'X' }))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    }
  });

  it('a writer sets ownerId to anyone with a plain update; nobody gains or loses sight', async () => {
    const before = await Promise.all(everyone().map(visible));
    await runAs(w.alice.id, () =>
      prisma.record.update({ where: { id: rn.id }, data: { ownerId: w.bob.id } }),
    );
    await runAs(w.alice.id, () =>
      prisma.record.update({ where: { id: ro.id }, data: { ownerId: null } }),
    );
    const owners = await prismaOwner.record.findMany({
      where: { id: { in: [ro.id, rn.id] } },
      select: { id: true, ownerId: true },
    });
    expect(Object.fromEntries(owners.map((r) => [r.id, r.ownerId]))).toEqual({
      [ro.id]: null,
      [rn.id]: w.bob.id,
    });
    expect(await Promise.all(everyone().map(visible))).toEqual(before);
  });
});

describe('ownerId changes nothing about links and mentions', () => {
  it('its project link and mention are visible like its twin’s', async () => {
    for (const uid of everyone()) {
      const links = await runAs(uid, () =>
        prisma.projectRecord.findMany({ where: { recordId: { in: [ro.id, rn.id] } } }),
      );
      const linked = links.map((l) => l.recordId);
      expect(linked.includes(ro.id), uid).toBe(linked.includes(rn.id));
      const mentions = (await runAs(uid, () => prisma.recordMention.findMany())).map(
        (m) => m.sourceId,
      );
      expect(mentions.includes(ro.id), uid).toBe(mentions.includes(rn.id));
    }
    const adminLinks = await runAs(w.admin.id, () =>
      prisma.projectRecord.findMany({ where: { recordId: ro.id } }),
    );
    expect(adminLinks).toHaveLength(1);
  });
});
