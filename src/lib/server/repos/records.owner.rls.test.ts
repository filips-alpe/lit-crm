import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { ForbiddenError } from '$lib/server/db/errors';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { recordVersion } from '$lib/recordMerge';
import { listRecordHistory } from './history';
import { listProjects } from './projects';
import {
  createRecord,
  deactivateRecord,
  purgeRecord,
  restoreRecord,
  updateRecord,
} from './records';

// Owner-only records (LIT-25): a record with ownerId set is visible to its owner STRICTLY ALONE.
//   RO  created by alice, assigned to dora, owned by bob; in project P (alice's), mentions R1;
//       eve has a WRITE grant on it, fay a READ grant on the whole type, admin is admin
//   bob is none of creator, assignee or grantee: only ownership gives him the record
let w: World;
let eve: { id: string };
let fay: { id: string };
let ro: { id: string };
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  eve = await prismaOwner.user.create({ data: { username: 'eve', name: 'EVE' } });
  fay = await prismaOwner.user.create({ data: { username: 'fay', name: 'FAY' } });
  ro = await prismaOwner.record.create({
    data: {
      typeId: w.type.id,
      title: 'RO',
      creatorId: w.alice.id,
      assigneeId: w.dora.id,
      ownerId: w.bob.id,
      sum: 77,
    },
  });
  await prismaOwner.projectRecord.create({ data: { projectId: w.project.id, recordId: ro.id } });
  await prismaOwner.recordMention.create({
    data: { sourceId: ro.id, entityId: w.r1.id, start: 0, end: 2 },
  });
  await prismaOwner.grant.create({ data: { userId: eve.id, recordId: ro.id, level: 'WRITE' } });
  await prismaOwner.grant.create({ data: { userId: fay.id, typeId: w.type.id, level: 'READ' } });
});
afterEach(() => vi.unstubAllEnvs());

const others = () => [w.alice.id, w.dora.id, eve.id, fay.id, w.admin.id];
const visible = (uid: string | null) =>
  runAs(uid, async () => (await prisma.record.findMany({ select: { id: true } })).map((r) => r.id));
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
const ownerOf = async (id: string) =>
  (await prismaOwner.record.findUnique({ where: { id }, select: { ownerId: true } }))?.ownerId;

function handedOff(r: object): unknown {
  return 'handedOff' in r ? r.handedOff : undefined;
}

describe('visibility', () => {
  it('only the owner sees it; creator, assignee, grantees and admin do not', async () => {
    expect(await visible(w.bob.id)).toContain(ro.id);
    for (const uid of others()) expect(await visible(uid)).not.toContain(ro.id);
    expect(await visible(null)).toEqual([]);
  });

  it('the gateway never sees it, not even for its owner', async () => {
    for (const uid of [w.bob.id, ...others()]) expect(await gatewaySees(uid)).not.toContain(ro.id);
  });

  it('the amounts view shows it to the owner only', async () => {
    expect(await amounts(w.bob.id)).toContain(ro.id);
    for (const uid of others()) expect(await amounts(uid)).not.toContain(ro.id);
  });

  it('other records stay as they were', async () => {
    expect(await visible(w.alice.id)).toContain(w.r1.id);
    expect(await visible(w.admin.id)).toEqual(expect.arrayContaining([w.r1.id, w.r2.id, w.rh.id]));
  });
});

describe('the owner writes', () => {
  it('edits, deactivates, restores and purges a record they neither created nor are assigned', async () => {
    const edited = await runAs(w.bob.id, () => updateRecord(ro.id, { title: 'RO2' }));
    expect(edited.title).toBe('RO2');
    expect(edited.sum).toBe(77); // the owner reads the amounts
    await runAs(w.bob.id, () => deactivateRecord(ro.id));
    await runAs(w.bob.id, () => restoreRecord(ro.id));
    await runAs(w.bob.id, () => deactivateRecord(ro.id));
    await runAs(w.bob.id, () => purgeRecord(ro.id));
    expect(await prismaOwner.record.findUnique({ where: { id: ro.id } })).toBeNull();
  });

  it('also when it is hidden (nobody else could see it anyway)', async () => {
    await prismaOwner.record.update({ where: { id: ro.id }, data: { hidden: true } });
    const out = await runAs(w.bob.id, () => updateRecord(ro.id, { title: 'RO3' }));
    expect(out.title).toBe('RO3');
    await runAs(w.bob.id, () => deactivateRecord(ro.id));
    expect(await visible(w.admin.id)).not.toContain(ro.id);
  });

  it('nobody else can write it, including the WRITE grantee and the admin', async () => {
    for (const uid of [w.alice.id, w.dora.id, eve.id, fay.id, w.admin.id]) {
      await expect(runAs(uid, () => updateRecord(ro.id, { title: 'X' }))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(runAs(uid, () => deactivateRecord(ro.id))).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(runAs(uid, () => purgeRecord(ro.id))).rejects.toBeInstanceOf(ForbiddenError);
    }
    expect((await prismaOwner.record.findUnique({ where: { id: ro.id } }))?.title).toBe('RO');
  });

  it('a raw delete or update by another user touches nothing', async () => {
    for (const uid of others()) {
      const n = await runAs(uid, () => prisma.record.updateMany({ data: { title: 'X' } }));
      expect(n.count).toBeGreaterThanOrEqual(0);
      await runAs(uid, () => prisma.record.deleteMany({ where: { id: ro.id } }));
    }
    expect((await prismaOwner.record.findUnique({ where: { id: ro.id } }))?.title).toBe('RO');
  });
});

describe('links, mentions, history', () => {
  it('its project link and mentions are hidden from everyone but the owner, admin included', async () => {
    for (const uid of [w.alice.id, w.admin.id]) {
      const links = await runAs(uid, () =>
        prisma.projectRecord.findMany({ where: { recordId: ro.id } }),
      );
      expect(links).toEqual([]);
      const mentions = await runAs(uid, () => prisma.recordMention.findMany());
      expect(mentions.map((m) => m.sourceId)).not.toContain(ro.id);
    }
    const mine = await runAs(w.bob.id, () => prisma.recordMention.findMany());
    // bob cannot read R1, so the mention is not his to see either way; it must not error
    expect(Array.isArray(mine)).toBe(true);
  });

  it('project record counts leave it out for non-owners, but purge blocking still counts it', async () => {
    const list = await runAs(w.alice.id, () => listProjects({}));
    expect(list.find((p) => p.id === w.project.id)?.recordCount).toBe(1); // R1 only
    const [{ n }] = await runAs(
      w.alice.id,
      () => prisma.$queryRaw<{ n: number }[]>`SELECT lit_project_link_count(${w.project.id}) AS n`,
    );
    expect(Number(n)).toBe(2);
  });

  it('its history is empty for everyone but the owner, admin included', async () => {
    // history only exists for app writes: bob writes, then the record is read by others
    await runAs(w.bob.id, () => updateRecord(ro.id, { title: 'RO2' }));
    const mine = await runAs(w.bob.id, () => listRecordHistory(ro.id));
    expect(mine.entries.length).toBeGreaterThan(0);
    for (const uid of others()) {
      const page = await runAs(uid, () => listRecordHistory(ro.id));
      expect(page.entries).toEqual([]);
    }
  });

  it('the admin cannot redact its history; it answers like an id without history', async () => {
    await runAs(w.bob.id, () => updateRecord(ro.id, { title: 'RO2' }));
    const redact = (id: string) =>
      runAs(w.admin.id, () => prisma.$executeRaw`SELECT lit_history_redact(${id}, ARRAY['title'])`);
    await expect(redact(ro.id)).rejects.toThrow(/no history for record/);
    await expect(redact('no-such-record')).rejects.toThrow(/no history for record/);
    const rows = await prismaOwner.history.findMany({
      where: { tableName: 'lit_record', entityId: ro.id },
    });
    expect(rows.some((h) => h.action === 'REDACT')).toBe(false);
    // once purged, the last known owner still keeps it
    await runAs(w.bob.id, () => deactivateRecord(ro.id));
    await runAs(w.bob.id, () => purgeRecord(ro.id));
    await expect(redact(ro.id)).rejects.toThrow(/no history for record/);
    // an unowned record with history is still redactable by the admin
    await runAs(w.alice.id, () => updateRecord(w.r1.id, { title: 'secret' }));
    await expect(redact(w.r1.id)).resolves.toBe(1);
  });
});

describe('hand-off', () => {
  it('a plain update that sets someone else as owner fails; the definer does it', async () => {
    const r = await runAs(w.alice.id, () =>
      createRecord({ typeId: w.type.id, creatorId: w.alice.id, title: 'H' }),
    );
    await expect(
      runAs(w.alice.id, () =>
        prisma.record.update({ where: { id: r.id }, data: { ownerId: w.bob.id } }),
      ),
    ).rejects.toThrow();
    await expect(
      runAs(w.alice.id, () =>
        prisma.record.updateMany({ where: { id: r.id }, data: { ownerId: w.bob.id } }),
      ),
    ).rejects.toThrow();
    expect(await ownerOf(r.id)).toBeNull();
    await runAs(
      w.alice.id,
      () => prisma.$executeRaw`SELECT lit_record_hand_off(${r.id}, ${w.bob.id})`,
    );
    expect(await ownerOf(r.id)).toBe(w.bob.id);
  });

  it('refuses a record the caller cannot write, a record owned by someone else, nobody and the gateway', async () => {
    await expect(
      runAs(
        w.bob.id,
        () => prisma.$executeRaw`SELECT lit_record_hand_off(${w.r1.id}, ${w.bob.id})`,
      ),
    ).rejects.toThrow();
    for (const uid of [w.alice.id, w.admin.id, eve.id]) {
      await expect(
        runAs(uid, () => prisma.$executeRaw`SELECT lit_record_hand_off(${ro.id}, ${uid})`),
      ).rejects.toThrow();
    }
    await expect(
      runAs(null, () => prisma.$executeRaw`SELECT lit_record_hand_off(${w.r1.id}, ${w.bob.id})`),
    ).rejects.toThrow();
    await expect(
      prismaOwner.$transaction([
        prismaOwner.$executeRaw`SELECT set_config('app.user_id', ${w.alice.id}, true)`,
        prismaOwner.$executeRawUnsafe('SET LOCAL ROLE lit_gateway'),
        prismaOwner.$executeRaw`SELECT lit_record_hand_off(${w.r1.id}, ${w.bob.id})`,
      ]),
    ).rejects.toThrow();
    expect(await ownerOf(ro.id)).toBe(w.bob.id);
    expect(await ownerOf(w.r1.id)).toBeNull();
  });

  it('updateRecord hands R1 from alice to bob: alice loses sight, bob gains it, history shows bob only', async () => {
    const out = await runAs(w.alice.id, () =>
      updateRecord(w.r1.id, { title: 'R1b', ownerId: w.bob.id }),
    );
    expect(handedOff(out)).toBe(true);
    expect(await ownerOf(w.r1.id)).toBe(w.bob.id);
    expect(await visible(w.alice.id)).not.toContain(w.r1.id);
    expect(await visible(w.admin.id)).not.toContain(w.r1.id);
    expect(await visible(w.bob.id)).toContain(w.r1.id);
    expect(await runAs(w.alice.id, () => listRecordHistory(w.r1.id))).toMatchObject({
      entries: [],
    });
    const page = await runAs(w.bob.id, () => listRecordHistory(w.r1.id));
    expect(page.entries.length).toBeGreaterThan(0);
    // The owner change resolves to a user, like the assignee (the raw id is dropped).
    expect(page.entries.find((e) => 'ownerId' in e.refs)?.refs.ownerId).toEqual({
      kind: 'user',
      label: 'BOB',
    });
    await expect(
      runAs(w.alice.id, () => updateRecord(w.r1.id, { title: 'again' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('a version-guarded update hands off too, also when nothing else changed', async () => {
    const before = await runAs(w.alice.id, () => updateRecord(w.r1.id, {}));
    const version = recordVersion(before.updatedAt);
    const out = await runAs(w.alice.id, () =>
      updateRecord(w.r1.id, { ownerId: w.bob.id }, { expectedVersion: version }),
    );
    expect(handedOff(out)).toBe(true);
    expect(await ownerOf(w.r1.id)).toBe(w.bob.id);
  });

  it('createRecord with another owner creates it and hands it off', async () => {
    const out = await runAs(w.alice.id, () =>
      createRecord({ typeId: w.type.id, creatorId: w.alice.id, title: 'N', ownerId: w.bob.id }),
    );
    expect(handedOff(out)).toBe(true);
    expect(await ownerOf(out.id)).toBe(w.bob.id);
    expect(await visible(w.alice.id)).not.toContain(out.id);
    expect(await visible(w.bob.id)).toContain(out.id);
  });

  it('owner = self or none is a plain write; the owner hands off onward and may clear it', async () => {
    const mine = await runAs(w.alice.id, () =>
      createRecord({ typeId: w.type.id, creatorId: w.alice.id, title: 'M', ownerId: w.alice.id }),
    );
    expect(handedOff(mine)).toBeUndefined();
    expect(await visible(w.alice.id)).toContain(mine.id);
    expect(await visible(w.admin.id)).not.toContain(mine.id);
    await runAs(w.alice.id, () => updateRecord(mine.id, { ownerId: w.dora.id }));
    expect(await ownerOf(mine.id)).toBe(w.dora.id);
    await runAs(w.dora.id, () => updateRecord(mine.id, { ownerId: null }));
    expect(await ownerOf(mine.id)).toBeNull();
    expect(await visible(w.admin.id)).toContain(mine.id);
  });

  it('a hand-off does not leak what the writer could not read', async () => {
    // eve (WRITE grant) hands RO's neighbour... but cannot name a record she cannot write
    await expect(
      runAs(eve.id, () => updateRecord(w.r1.id, { ownerId: eve.id })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
