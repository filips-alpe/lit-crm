import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { listRecords, listReminders } from './records';

// LIT-28 reminders strip under RLS (see makeWorld for the base world). All made by alice:
//   S1 dora 2026-01-01   S2 dora 2026-03-01   S3 bob 2026-02-01   S4 nobody 2026-04-01
//   SI inactive, dora, 2025-01-01   SY a system type, dora, 2024-01-01
//   SO bob's (ownerId alice), dora, 2023-01-01   (R1 has no start)
let w: World;
let ids: Record<'s1' | 's2' | 's3' | 's4' | 'si' | 'sy' | 'so', string>;
const d = (iso: string) => new Date(`${iso}T09:00:00Z`);

beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  const sys = await prismaOwner.type.create({
    data: { code: 'sys', system: true, layout: { fields: [] } },
  });
  const mk = (data: Record<string, unknown>) =>
    prismaOwner.record
      .create({ data: { typeId: w.type.id, creatorId: w.alice.id, ...data } as never })
      .then((r) => r.id);
  ids = {
    s1: await mk({ title: 'S1', assigneeId: w.dora.id, start: d('2026-01-01') }),
    s2: await mk({ title: 'S2', assigneeId: w.dora.id, start: d('2026-03-01') }),
    s3: await mk({ title: 'S3', assigneeId: w.bob.id, start: d('2026-02-01') }),
    s4: await mk({ title: 'S4', start: d('2026-04-01') }),
    si: await mk({
      title: 'SI',
      assigneeId: w.dora.id,
      start: d('2025-01-01'),
      status: 'INACTIVE',
    }),
    sy: await mk({ typeId: sys.id, title: 'SY', assigneeId: w.dora.id, start: d('2024-01-01') }),
    // bob's, unassigned; its ownerId alice is a plain field and gives her nothing
    so: await mk({
      title: 'SO',
      creatorId: w.bob.id,
      ownerId: w.alice.id,
      start: d('2023-01-01'),
    }),
  };
});
afterEach(() => vi.unstubAllEnvs());

describe('listReminders', () => {
  it('gives All first, then the earliest pending reminder per assignee; inactive, system and unreadable records never count', async () => {
    const out = await runAs(w.alice.id, () => listReminders());
    expect(out).toEqual([
      { assigneeId: null, start: d('2026-01-01'), count: 4 },
      { assigneeId: w.dora.id, start: d('2026-01-01'), count: 2 },
      { assigneeId: w.bob.id, start: d('2026-02-01'), count: 1 },
    ]);
  });

  it('the creator reads their record (its ownerId alice does not); their own assignment still counts', async () => {
    expect(await runAs(w.bob.id, () => listReminders())).toEqual([
      { assigneeId: null, start: d('2023-01-01'), count: 2 },
      { assigneeId: w.bob.id, start: d('2026-02-01'), count: 1 },
    ]);
  });

  it('counts only what the user can read', async () => {
    // dora reads the two records assigned to her, bob his own assignment
    const dora = await runAs(w.dora.id, () => listReminders());
    expect(dora).toEqual([
      { assigneeId: null, start: d('2026-01-01'), count: 2 },
      { assigneeId: w.dora.id, start: d('2026-01-01'), count: 2 },
    ]);
    expect(await runAs(null, () => listReminders())).toEqual([]);
  });

  it('an inactive record leaves the strip, restoring it brings it back', async () => {
    await prismaOwner.record.update({ where: { id: ids.s1 }, data: { status: 'INACTIVE' } });
    const out = await runAs(w.alice.id, () => listReminders());
    expect(out).toContainEqual({ assigneeId: w.dora.id, start: d('2026-03-01'), count: 1 });
    expect(out[0]).toMatchObject({ assigneeId: null, count: 3, start: d('2026-02-01') });
  });
});

describe('scheduled filter', () => {
  it('lists only records with a start, in the default (non-system, active) list', async () => {
    const { rows } = await runAs(w.alice.id, () => listRecords({ scheduled: true, pageSize: 50 }));
    expect(rows.map((r) => r.id).sort()).toEqual([ids.s1, ids.s2, ids.s3, ids.s4].sort());
  });

  it('combines with assignee', async () => {
    const { rows } = await runAs(w.alice.id, () =>
      listRecords({ scheduled: true, assigneeId: w.bob.id }),
    );
    expect(rows.map((r) => r.id)).toEqual([ids.s3]);
  });
});
