import { beforeEach, describe, expect, it } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { RecordConflictError, recordVersion, type RecordFields } from '$lib/recordMerge';
import { updateRecord, type UpdateRecordInput } from './records';

// Truly parallel writers: two users save the same record from the same loaded version at the
// same moment. Whatever the interleaving, exactly one write lands first; the other either merges
// (different fields) or is refused with a conflict (same field). No change is ever lost silently:
// the final row and the history agree with what each caller was told.
//   alice  creates R1 (in project P);  admin  may write everything

let w: World;
beforeEach(async () => {
  w = await makeWorld();
});

type HistoryRow = { changed: string[] | null; actorId: string | null };
const updatesOf = (id: string) =>
  prismaOwner.$queryRaw<HistoryRow[]>`SELECT changed, "actorId" FROM lit_history
    WHERE "entityId" = ${id} AND "tableName" = 'lit_record' AND action = 'UPDATE' ORDER BY id`;
const linksOf = async (id: string) =>
  (await prismaOwner.projectRecord.findMany({ where: { recordId: id } }))
    .map((l) => l.projectId)
    .sort();

async function loaded(id: string) {
  const row = await prismaOwner.record.findUniqueOrThrow({ where: { id } });
  const base: RecordFields = { title: row.title, note: row.note, projectIds: await linksOf(id) };
  return { version: recordVersion(row.updatedAt), base };
}

/** Both saves start together from the same version, as two different users. */
async function race(id: string, mine: UpdateRecordInput, theirs: UpdateRecordInput) {
  const { version, base } = await loaded(id);
  const save = (userId: string, input: UpdateRecordInput) =>
    runAs(userId, () => updateRecord(id, input, { expectedVersion: version, base }));
  return Promise.allSettled([save(w.alice.id, mine), save(w.admin.id, theirs)]);
}

const ROUNDS = 24;

// Each case runs ROUNDS races against the database; allow well past the 5 s default.
describe('parallel writers on one record', { timeout: 60_000 }, () => {
  it('same field: exactly one save lands, the other gets a conflict', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const before = (await updatesOf(w.r1.id)).length;
      const results = await race(w.r1.id, { title: `alice ${i}` }, { title: `admin ${i}` });

      const won = results.flatMap((r, k) => (r.status === 'fulfilled' ? [k] : []));
      expect(won, `round ${i}`).toHaveLength(1);
      const lost = results[1 - won[0]];
      expect(lost.status).toBe('rejected');
      const err = (lost as PromiseRejectedResult).reason;
      expect(err, `round ${i}`).toBeInstanceOf(RecordConflictError);
      const winner = won[0] === 0 ? 'alice' : 'admin';
      expect((err as RecordConflictError).conflicts).toMatchObject([
        { field: 'title', current: `${winner} ${i}` },
      ]);

      const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: w.r1.id } });
      expect(row.title, `round ${i}`).toBe(`${winner} ${i}`);
      const added = (await updatesOf(w.r1.id)).slice(before);
      expect(added, `round ${i}`).toEqual([
        { changed: ['title'], actorId: won[0] === 0 ? w.alice.id : w.admin.id },
      ]);
    }
  });

  it('different fields: both saves land, merged, each recorded once', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const before = (await updatesOf(w.r1.id)).length;
      const results = await race(w.r1.id, { title: `alice ${i}` }, { note: `admin ${i}` });
      expect(
        results.map((r) => r.status),
        `round ${i}: ${results.map((r) => (r.status === 'rejected' ? String(r.reason) : 'ok'))}`,
      ).toEqual(['fulfilled', 'fulfilled']);

      const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: w.r1.id } });
      expect({ title: row.title, note: row.note }, `round ${i}`).toEqual({
        title: `alice ${i}`,
        note: `admin ${i}`,
      });
      const added = (await updatesOf(w.r1.id)).slice(before);
      expect(added, `round ${i}`).toHaveLength(2);
      expect(added).toEqual(
        expect.arrayContaining([
          { changed: ['title'], actorId: w.alice.id },
          { changed: ['note'], actorId: w.admin.id },
        ]),
      );
    }
  });

  it('a field and a project change from two users both land', async () => {
    const q = await prismaOwner.project.create({ data: { code: 'Q', creatorId: w.alice.id } });
    for (let i = 0; i < ROUNDS; i++) {
      const projects = i % 2 ? [w.project.id] : [w.project.id, q.id];
      const results = await race(w.r1.id, { title: `alice ${i}` }, { projectIds: projects });
      expect(
        results.map((r) => r.status),
        `round ${i}: ${results.map((r) => (r.status === 'rejected' ? String(r.reason) : 'ok'))}`,
      ).toEqual(['fulfilled', 'fulfilled']);
      const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: w.r1.id } });
      expect(row.title, `round ${i}`).toBe(`alice ${i}`);
      expect(await linksOf(w.r1.id), `round ${i}`).toEqual([...projects].sort());
    }
  });

  it('same project set changed two ways: one lands, the other conflicts', async () => {
    const q = await prismaOwner.project.create({ data: { code: 'Q', creatorId: w.alice.id } });
    const r = await prismaOwner.project.create({ data: { code: 'R', creatorId: w.alice.id } });
    for (let i = 0; i < ROUNDS; i++) {
      const mine = [w.project.id, q.id];
      const theirs = [w.project.id, r.id];
      const results = await race(w.r1.id, { projectIds: mine }, { projectIds: theirs });
      const won = results.flatMap((res, k) => (res.status === 'fulfilled' ? [k] : []));
      expect(won, `round ${i}`).toHaveLength(1);
      const err = (results[1 - won[0]] as PromiseRejectedResult).reason;
      expect(err, `round ${i}`).toBeInstanceOf(RecordConflictError);
      expect(await linksOf(w.r1.id), `round ${i}`).toEqual([...(won[0] ? theirs : mine)].sort());
      // Reset to a single link for the next round (owner write, outside the race).
      await prismaOwner.projectRecord.deleteMany({
        where: { recordId: w.r1.id, projectId: { in: [q.id, r.id] } },
      });
    }
  });
});

// Found by e2e/record-conflict.e2e.ts: the app's role cannot read the amount columns on the
// table, so the merge's re-read must take them from the access view or every stale amount
// edit would clash with an empty "current".
describe('stale amount edits as a real user', () => {
  it('an amount change merges with someone else’s title change', async () => {
    await prismaOwner.record.update({ where: { id: w.r1.id }, data: { sum: 10 } });
    const { version, base } = await loaded(w.r1.id);
    const withSum = { ...base, sum: 10 };
    await runAs(w.alice.id, () =>
      updateRecord(w.r1.id, { title: 'alice title' }, { expectedVersion: version, base: withSum }),
    );
    await runAs(w.admin.id, () =>
      updateRecord(w.r1.id, { sum: 42 }, { expectedVersion: version, base: withSum }),
    );
    const row = await prismaOwner.record.findUniqueOrThrow({
      where: { id: w.r1.id },
      select: { title: true, sum: true },
    });
    expect([row.title, row.sum?.toString()]).toEqual(['alice title', '42']);
  });

  it('two amount changes clash, and the conflict shows the stored amount', async () => {
    await prismaOwner.record.update({ where: { id: w.r1.id }, data: { sum: 10 } });
    const { version, base } = await loaded(w.r1.id);
    const withSum = { ...base, sum: 10 };
    await runAs(w.alice.id, () =>
      updateRecord(w.r1.id, { sum: 20 }, { expectedVersion: version, base: withSum }),
    );
    const err = await runAs(w.admin.id, () =>
      updateRecord(w.r1.id, { sum: 42 }, { expectedVersion: version, base: withSum }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RecordConflictError);
    expect((err as RecordConflictError).conflicts).toMatchObject([
      { field: 'sum', current: 20, incoming: 42 },
    ]);
  });
});
