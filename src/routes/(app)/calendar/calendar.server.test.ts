import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import type { CalendarEvent } from '$lib/records/calendar';
import { GET } from './events/+server';
import { POST } from './reschedule/+server';

// LIT-30 calendar server under RLS (see makeWorld). Schedulable type "task" (writes start/end).
// All made by alice, assigned to dora unless noted:
//   E1 2026-05-10 09:00 (project P, colour #aa0000)   E2 2026-05-12 all day   E3 2026-07-01
//   EB assigned to bob   EI inactive   ES system type   EH hidden (alice only, admin-only)
//   dora (the assignee) writes E1/E2/E3; bob writes EB and has a READ grant on E1 only.
let w: World;
let ids: Record<'e1' | 'e2' | 'e3' | 'eb' | 'ei' | 'es' | 'eh', string>;
const at = (iso: string) => new Date(`${iso}Z`);

beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  const task = await prismaOwner.type.create({
    data: {
      code: 'task',
      color: '#00aa00',
      layout: {
        fields: [
          { id: 'title', label: 'Title', kind: 'text', writeTo: 'title' },
          { id: 'start', label: 'Start', kind: 'date', writeTo: 'start' },
          { id: 'end', label: 'End', kind: 'date', writeTo: 'end' },
        ],
      },
    },
  });
  const sys = await prismaOwner.type.create({
    data: {
      code: 'sys',
      system: true,
      layout: { fields: [{ id: 's', label: 'S', kind: 'date', writeTo: 'start' }] },
    },
  });
  const mk = (data: Record<string, unknown>) =>
    prismaOwner.record
      .create({
        data: { typeId: task.id, creatorId: w.alice.id, assigneeId: w.dora.id, ...data } as never,
      })
      .then((r) => r.id);
  ids = {
    e1: await mk({ title: 'E1', start: at('2026-05-10T09:00:00') }),
    e2: await mk({ title: 'E2', start: at('2026-05-12T00:00:00'), allDay: true }),
    e3: await mk({ title: 'E3', start: at('2026-07-01T09:00:00') }),
    eb: await mk({ title: 'EB', assigneeId: w.bob.id, start: at('2026-05-11T09:00:00') }),
    ei: await mk({ title: 'EI', status: 'INACTIVE', start: at('2026-05-11T10:00:00') }),
    es: await mk({ typeId: sys.id, title: 'ES', start: at('2026-05-11T11:00:00') }),
    eh: await mk({ title: 'EH', hidden: true, start: at('2026-05-11T12:00:00') }),
  };
  const p = await prismaOwner.project.update({
    where: { id: w.project.id },
    data: { color: '#aa0000' },
  });
  await prismaOwner.projectRecord.create({ data: { projectId: p.id, recordId: ids.e1 } });
  await prismaOwner.grant.createMany({
    data: [{ userId: w.bob.id, recordId: ids.e1, level: 'READ' }],
  });
});
afterEach(() => vi.unstubAllEnvs());

const events = (uid: string | null, search = '?start=2026-05-01&end=2026-06-01') =>
  runAs(uid ?? w.alice.id, async () =>
    GET({
      url: new URL(`/calendar/events${search}`, 'http://localhost'),
      locals: { user: uid ? { id: uid } : null },
    } as never),
  );
const titles = async (res: Response) =>
  ((await res.json()) as { events: (CalendarEvent & { id: string })[] }).events;

const move = (uid: string, body: Record<string, unknown>) =>
  runAs(uid, async () =>
    POST({
      request: new Request('http://localhost/calendar/reschedule', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
      locals: { user: { id: uid } },
    } as never),
  );
const versionOf = async (id: string) =>
  (await prismaOwner.record.findUniqueOrThrow({ where: { id } })).updatedAt.toISOString();

describe('/calendar/events', () => {
  it('401 when signed out, 400 for a bad or over-long window', async () => {
    expect((await events(null)).status).toBe(401);
    expect((await events(w.alice.id, '')).status).toBe(400);
    expect((await events(w.alice.id, '?start=2026-06-01&end=2026-05-01')).status).toBe(400);
    expect((await events(w.alice.id, '?start=2026-01-01&end=2027-01-01')).status).toBe(400);
  });

  it('returns active, non-system, readable events in the window, earliest first', async () => {
    const out = await titles(await events(w.alice.id));
    expect(out.map((e) => e.title)).toEqual(['E1', 'EB', 'E2']);
    expect(out.map((e) => e.id)).not.toContain(ids.ei);
    expect(out.map((e) => e.id)).not.toContain(ids.es);
    expect(out.find((e) => e.title === 'E2')?.allDay).toBe(true);
  });

  it('colours by the first linked project, else the type; editable follows write access', async () => {
    const alice = await titles(await events(w.alice.id));
    expect(alice.find((e) => e.title === 'E1')?.color).toBe('#aa0000');
    expect(alice.find((e) => e.title === 'E2')?.color).toBe('#00aa00');
    expect(alice.every((e) => e.editable)).toBe(true);
    const dora = await titles(await events(w.dora.id));
    expect(dora.map((e) => e.title)).toEqual(['E1', 'E2']);
    expect(dora.every((e) => e.editable)).toBe(true);
    const bob = await titles(await events(w.bob.id));
    expect(bob.map((e) => [e.title, e.editable])).toEqual([
      ['E1', false],
      ['EB', true],
    ]);
  });

  it('filters by assignee and by window; an unreadable record is absent', async () => {
    const bob = await titles(
      await events(w.alice.id, `?start=2026-05-01&end=2026-06-01&assignee=${w.bob.id}`),
    );
    expect(bob.map((e) => e.title)).toEqual(['EB']);
    const july = await titles(await events(w.alice.id, '?start=2026-06-15&end=2026-08-01'));
    expect(july.map((e) => e.title)).toEqual(['E3']);
    expect((await titles(await events(w.bob.id))).map((e) => e.id)).not.toContain(ids.e2);
  });
});

describe('/calendar/reschedule', () => {
  it('saves start/end/allDay through the repo, bumps the version and writes history', async () => {
    const version = await versionOf(ids.e1);
    const res = await move(w.alice.id, {
      id: ids.e1,
      start: '2026-05-20T10:00:00.000Z',
      end: '2026-05-20T11:00:00.000Z',
      allDay: false,
      version,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { version: string };
    expect(body.version).not.toBe(version);
    const row = await prismaOwner.record.findUniqueOrThrow({ where: { id: ids.e1 } });
    expect(row.start).toEqual(at('2026-05-20T10:00:00'));
    expect(row.end).toEqual(at('2026-05-20T11:00:00'));
    expect(row.allDay).toBe(false);
    const history = await prismaOwner.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM "lit_history"
      WHERE "tableName" = 'lit_record' AND "entityId" = ${ids.e1} AND "action" = 'UPDATE'
        AND 'start' = ANY("changed")`;
    expect(Number(history[0].n)).toBeGreaterThan(0);
  });

  it('a midnight start becomes all day (LIT-28 rules)', async () => {
    const res = await move(w.alice.id, {
      id: ids.e1,
      start: '2026-05-21T00:00:00.000Z',
      end: null,
      allDay: false,
      version: await versionOf(ids.e1),
    });
    expect(res.status).toBe(200);
    expect((await prismaOwner.record.findUniqueOrThrow({ where: { id: ids.e1 } })).allDay).toBe(
      true,
    );
  });

  it('refuses an end before the start (400) and a record without an assignee (400)', async () => {
    const bad = await move(w.alice.id, {
      id: ids.e1,
      start: '2026-05-20T10:00:00.000Z',
      end: '2026-05-20T09:00:00.000Z',
      allDay: false,
      version: await versionOf(ids.e1),
    });
    expect(bad.status).toBe(400);
    await prismaOwner.record.update({ where: { id: ids.e3 }, data: { assigneeId: null } });
    const none = await move(w.alice.id, {
      id: ids.e3,
      start: '2026-07-02T10:00:00.000Z',
      end: null,
      allDay: false,
      version: await versionOf(ids.e3),
    });
    expect(none.status).toBe(400);
  });

  it('refuses a read-only user (403) and leaves the record untouched; the assignee writes', async () => {
    const before = await prismaOwner.record.findUniqueOrThrow({ where: { id: ids.e1 } });
    const res = await move(w.bob.id, {
      id: ids.e1,
      start: '2026-05-25T10:00:00.000Z',
      end: null,
      allDay: false,
      version: before.updatedAt.toISOString(),
    });
    expect(res.status).toBe(403);
    expect((await prismaOwner.record.findUniqueOrThrow({ where: { id: ids.e1 } })).start).toEqual(
      before.start,
    );
    const ok = await move(w.bob.id, {
      id: ids.eb,
      start: '2026-05-26T00:00:00.000Z',
      end: null,
      allDay: true,
      version: await versionOf(ids.eb),
    });
    expect(ok.status).toBe(200);
  });

  it('404 for an unreadable record; 409 with the current version for a stale drag', async () => {
    const gone = await move(w.bob.id, {
      id: ids.e2,
      start: '2026-05-25T10:00:00.000Z',
      end: null,
      allDay: false,
      version: await versionOf(ids.e2),
    });
    expect(gone.status).toBe(404);
    const stale = await versionOf(ids.e1);
    await prismaOwner.record.update({
      where: { id: ids.e1 },
      data: { start: at('2026-05-15T09:00:00') },
    });
    const res = await move(w.alice.id, {
      id: ids.e1,
      start: '2026-05-25T10:00:00.000Z',
      end: null,
      allDay: false,
      version: stale,
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { version: string | null }).version).toBe(
      await versionOf(ids.e1),
    );
  });
});
