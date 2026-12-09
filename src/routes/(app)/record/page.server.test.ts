import { describe, expect, it } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { saveTemplate } from '$lib/server/repos/templates';
import { addType } from '$lib/server/repos/types';
import { actions, load } from './+page.server';
import { load as layoutLoad } from './+layout.server';

async function makeUser(isAdmin = false) {
  return prisma.user.create({
    data: { username: `u-${Date.now()}-${Math.random()}`, name: 'Tester', isAdmin },
  });
}

function loadEvent(url: string, user: { id: string }) {
  return {
    url: new URL(url, 'http://localhost'),
    locals: { user },
  } as never;
}

function postEvent(url: string, user: { id: string }, form: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.set(k, v);
  return {
    url: new URL(url, 'http://localhost'),
    locals: { user },
    request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
  } as never;
}

describe('/record load', () => {
  it('returns nulls when no ?type= query param is present', async () => {
    const user = await makeUser();
    const data = (await load(loadEvent('/record', user))) as {
      form: unknown;
      layout: unknown;
      typeId: unknown;
    };
    expect(data).toEqual({ form: null, layout: null, typeId: null, templates: [] });
  });

  it('returns form + layout when ?type= points to a type with fields', async () => {
    const user = await makeUser();
    const type = await addType({
      code: 'WITH_LAYOUT',
      layout: {
        fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note', defaultValue: 'hi' }],
      },
    });
    const data = (await load(loadEvent(`/record?type=${type.id}`, user))) as {
      form: { data: { note: string } };
      layout: { fields: unknown[] };
      typeId: string;
    };
    expect(data.typeId).toBe(type.id);
    expect(data.layout.fields.length).toBe(1);
    expect(data.form.data.note).toBe('hi');
  });

  it('ships only the labels for relation values the form starts with', async () => {
    const user = await makeUser();
    const preset = await prisma.user.create({
      data: { username: `opt-${Date.now()}-${Math.random()}`, name: 'Preset' },
    });
    await prisma.user.create({
      data: { username: `opt2-${Date.now()}-${Math.random()}`, name: 'Bystander' },
    });
    const type = await addType({
      code: 'RELOPTS',
      layout: {
        fields: [
          { id: 'a', label: 'Author', kind: 'user', writeTo: 'creatorId', defaultValue: preset.id },
          { id: 'r', label: 'Replies to', kind: 'record', writeTo: 'recordId' },
        ],
      },
    });
    const data = (await load(loadEvent(`/record?type=${type.id}`, user))) as {
      options: { users: { id: string }[]; records: { id: string }[] };
    };
    expect(data.options.users.map((u) => u.id)).toEqual([preset.id]);
    expect(data.options.records).toEqual([]);
  });

  it('omits user/record options for a plain layout', async () => {
    const user = await makeUser();
    const type = await addType({
      code: 'PLAINOPTS',
      layout: { fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note' }] },
    });
    const data = (await load(loadEvent(`/record?type=${type.id}`, user))) as {
      options: { users: unknown[]; records: unknown[] };
    };
    expect(data.options.users).toEqual([]);
    expect(data.options.records).toEqual([]);
  });

  it('returns nulls when the type has an empty layout', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'EMPTY', layout: { fields: [] } });
    const data = (await load(loadEvent(`/record?type=${type.id}`, user))) as {
      form: unknown;
    };
    expect(data.form).toBeNull();
  });
});

describe('/record save action', () => {
  it('rejects when no type is selected', async () => {
    const user = await makeUser();
    const result = await actions.save(postEvent('/record', user, { note: 'x' }));
    expect((result as { status: number }).status).toBe(400);
  });

  it('persists a record under the type from the URL, ignoring form typeId override', async () => {
    const user = await makeUser();
    const realType = await addType({
      code: 'REAL',
      layout: { fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note' }] },
    });
    const sneakyType = await addType({ code: 'SNEAKY', layout: { fields: [] } });
    await actions.save(
      postEvent(`/record?type=${realType.id}`, user, { note: 'hello', typeId: sneakyType.id }),
    );
    const records = await prisma.record.findMany({ where: { typeId: realType.id } });
    expect(records.length).toBe(1);
    expect(records[0].note).toBe('hello');
    const sneakyRecords = await prisma.record.findMany({ where: { typeId: sneakyType.id } });
    expect(sneakyRecords.length).toBe(0);
  });

  it('a non-admin is always the creator, whatever the form posts', async () => {
    const user = await makeUser();
    const other = await makeUser();
    const type = await addType({
      code: 'CREATORLOCK',
      layout: { fields: [{ id: 'c', label: 'Author', kind: 'user', writeTo: 'creatorId' }] },
    });
    await actions.save(postEvent(`/record?type=${type.id}`, user, { creatorId: other.id }));
    const records = await prisma.record.findMany({ where: { typeId: type.id } });
    expect(records.length).toBe(1);
    expect(records[0].creatorId).toBe(user.id);
  });

  it('an admin may pick the creator: it uses the form-selected creator over the logged-in user', async () => {
    const user = await makeUser(true);
    const chosen = await makeUser();
    const type = await addType({
      code: 'CREATORFIELD',
      layout: { fields: [{ id: 'c', label: 'Author', kind: 'user', writeTo: 'creatorId' }] },
    });
    await actions.save(postEvent(`/record?type=${type.id}`, user, { creatorId: chosen.id }));
    const records = await prisma.record.findMany({ where: { typeId: type.id } });
    expect(records.length).toBe(1);
    expect(records[0].creatorId).toBe(chosen.id);
  });

  it('maps an unparseable date to a 400 field error, not a 500', async () => {
    const user = await makeUser();
    // A text field writing to a date column slips past layout validation; the repo still guards it.
    const type = await addType({
      code: 'BADDATE',
      layout: { fields: [{ id: 'd', label: 'When', kind: 'text', writeTo: 'date' }] },
    });
    const result = (await actions.save(
      postEvent(`/record?type=${type.id}`, user, { date: 'not-a-date' }),
    )) as { status: number; data: { form: { errors: { date?: unknown } } } };
    expect(result.status).toBe(400);
    expect(result.data.form.errors.date).toBeDefined();
    expect(await prisma.record.count({ where: { typeId: type.id } })).toBe(0);
  });

  it('links the selected projects on save', async () => {
    const user = await makeUser();
    const type = await addType({
      code: 'PJSAVE',
      layout: { fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note' }] },
    });
    const p1 = await prisma.project.create({
      data: { code: `ps-${Date.now()}-${Math.random()}` },
    });
    const p2 = await prisma.project.create({
      data: { code: `pt-${Date.now()}-${Math.random()}` },
    });

    const url = `/record?type=${type.id}`;
    const fd = new FormData();
    fd.set('note', 'x');
    fd.append('projectIds', p1.id);
    fd.append('projectIds', p2.id);
    const event = {
      url: new URL(url, 'http://localhost'),
      locals: { user },
      request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
    } as never;
    await actions.save(event);

    const records = await prisma.record.findMany({
      where: { typeId: type.id },
      include: { projects: true },
    });
    expect(records.length).toBe(1);
    expect(records[0].projects.map((pr) => pr.projectId).sort()).toEqual([p1.id, p2.id].sort());
  });

  it('rejects an unknown project id with a 400 instead of saving', async () => {
    const user = await makeUser();
    const type = await addType({
      code: 'PJBAD',
      layout: { fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note' }] },
    });

    const url = `/record?type=${type.id}`;
    const fd = new FormData();
    fd.set('note', 'x');
    fd.append('projectIds', 'no-such-project');
    const event = {
      url: new URL(url, 'http://localhost'),
      locals: { user },
      request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
    } as never;
    const result = await actions.save(event);

    expect((result as { status: number }).status).toBe(400);
    expect(await prisma.record.count({ where: { typeId: type.id } })).toBe(0);
  });

  describe('required-project layout option', () => {
    type SaveFail = {
      status: number;
      data: { form: { errors: { projectIds?: unknown } } };
    };
    async function post(typeId: string, user: { id: string }, projectIds: string[]) {
      const url = `/record?type=${typeId}`;
      const fd = new FormData();
      fd.set('note', 'x');
      for (const id of projectIds) fd.append('projectIds', id);
      return (await actions.save({
        url: new URL(url, 'http://localhost'),
        locals: { user },
        request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
      } as never)) as SaveFail;
    }
    const project = () =>
      prisma.project.create({ data: { code: `rq-${Date.now()}-${Math.random()}` } });
    const note = { id: 'n', label: 'Note', kind: 'text' as const, writeTo: 'note' as const };

    it('refuses a record without a project when the type requires one, on the project field', async () => {
      const user = await makeUser();
      const type = await addType({
        code: `RQ-${Date.now()}`,
        layout: { fields: [note], projects: 'required' },
      });
      const result = await post(type.id, user, []);
      expect(result.status).toBe(400);
      expect(result.data.form.errors.projectIds).toBeDefined();
      expect(await prisma.record.count({ where: { typeId: type.id } })).toBe(0);

      const p = await project();
      await post(type.id, user, [p.id]);
      expect(await prisma.record.count({ where: { typeId: type.id } })).toBe(1);
    });

    it('refuses two projects when the type wants exactly one', async () => {
      const user = await makeUser();
      const type = await addType({
        code: `RQ1-${Date.now()}`,
        layout: { fields: [note], projects: 'exactlyOne' },
      });
      const [p1, p2] = [await project(), await project()];
      const result = await post(type.id, user, [p1.id, p2.id]);
      expect(result.status).toBe(400);
      expect(result.data.form.errors.projectIds).toBeDefined();
      await post(type.id, user, [p1.id]);
      expect(await prisma.record.count({ where: { typeId: type.id } })).toBe(1);
    });

    it('does not flag the empty project selection when the form first loads', async () => {
      const user = await makeUser();
      const type = await addType({
        code: `RQL-${Date.now()}`,
        layout: { fields: [note], projects: 'required' },
      });
      const data = (await load(loadEvent(`/record?type=${type.id}`, user))) as {
        form: { errors: { projectIds?: unknown } };
        options: { projectRule?: string };
      };
      expect(data.form.errors.projectIds).toBeUndefined();
      expect(data.options.projectRule).toBe('required');
    });
  });

  it('defaults the creator to the logged-in user when the form omits one', async () => {
    const user = await makeUser();
    const type = await addType({
      code: 'NOCREATOR',
      layout: { fields: [{ id: 'n', label: 'Note', kind: 'text', writeTo: 'note' }] },
    });
    await actions.save(postEvent(`/record?type=${type.id}`, user, { note: 'x' }));
    const records = await prisma.record.findMany({ where: { typeId: type.id } });
    expect(records[0].creatorId).toBe(user.id);
  });
});

describe('/record auth', () => {
  it('load and save redirect unauthenticated callers to /login', async () => {
    const anon = { url: new URL('http://localhost/record'), locals: {} } as never;
    await expect(load(anon)).rejects.toMatchObject({ location: '/login?redirectTo=%2Frecord' });
    await expect(actions.save(anon)).rejects.toMatchObject({
      location: '/login?redirectTo=%2Frecord',
    });
    await expect(layoutLoad(anon)).rejects.toMatchObject({
      location: '/login?redirectTo=%2Frecord',
    });
  });
});

describe('/record save: schedulable types (LIT-28)', () => {
  const layout = {
    fields: [
      { id: 't', label: 'Title', kind: 'text' as const, writeTo: 'title' },
      { id: 's', label: 'Start', kind: 'datetime' as const, writeTo: 'start' },
      { id: 'e', label: 'End', kind: 'datetime' as const, writeTo: 'end' },
      { id: 'a', label: 'Assignee', kind: 'user' as const, writeTo: 'assigneeId' },
    ],
  };

  async function post(typeId: string, user: { id: string }, form: Record<string, string>) {
    return (await actions.save!(postEvent(`/record?type=${typeId}`, user, form))) as {
      status?: number;
      data?: { form: { errors: Record<string, string[]> } };
    };
  }

  it('refuses a start without an assignee and an end before the start, as field errors', async () => {
    const user = await makeUser();
    const type = await addType({ code: `SCHED-${Date.now()}`, layout });
    const noAssignee = await post(type.id, user, { title: 'a', start: '2026-12-10T09:30' });
    expect(noAssignee.status).toBe(400);
    expect(noAssignee.data?.form.errors.assigneeId).toEqual([
      'An assignee is required when a start is set',
    ]);

    const backwards = await post(type.id, user, {
      title: 'b',
      start: '2026-12-10T09:30',
      end: '2026-12-10T08:00',
      assigneeId: user.id,
    });
    expect(backwards.status).toBe(400);
    expect(backwards.data?.form.errors.end).toEqual(['The end cannot be before the start']);
  });

  it('saves allDay for a 00:00 start and leaves non-schedulable types alone', async () => {
    const user = await makeUser();
    const type = await addType({ code: `SCHED2-${Date.now()}`, layout });
    const ok = await post(type.id, user, {
      title: 'c',
      start: '2026-12-10T00:00:00Z',
      assigneeId: user.id,
    });
    expect(ok.status).toBeUndefined();
    const row = await prisma.record.findFirstOrThrow({ where: { typeId: type.id } });
    expect(row.allDay).toBe(true);

    const plain = await addType({
      code: `PLAIN-${Date.now()}`,
      layout: { fields: [{ id: 't', label: 'T', kind: 'text', writeTo: 'title' }] },
    });
    const saved = await post(plain.id, user, { title: 'p' });
    expect(saved.status).toBeUndefined();
    const prow = await prisma.record.findFirstOrThrow({ where: { typeId: plain.id } });
    expect(prow.allDay).toBeNull();
  });
});

describe('/record load templates (LIT-29)', () => {
  it('lists only the templates of the chosen type, with layout-writable prefill', async () => {
    await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
    const user = await makeUser();
    const layout = {
      fields: [
        { id: 'n', label: 'Note', kind: 'text' as const, writeTo: 'title' },
        { id: 'b', label: 'Body', kind: 'text' as const, writeTo: 'text' },
      ],
    };
    const a = await addType({ code: `TPL-A-${Date.now()}`, layout });
    const b = await addType({ code: `TPL-B-${Date.now()}`, layout });
    const tpl = (typeId: string, label: string) =>
      saveTemplate({ label, typeId, values: { title: 'T', text: 'X' }, projectIds: [] });
    const { runAs } = await import('$lib/server/db/context');
    await runAs(user.id, () => tpl(a.id, 'For A'));
    await runAs(user.id, () => tpl(b.id, 'For B'));
    const data = (await runAs(user.id, async () =>
      load(loadEvent(`/record?type=${a.id}`, user)),
    )) as {
      templates: { label: string; values: Record<string, unknown> }[];
    };
    expect(data.templates.map((t) => t.label)).toEqual(['For A']);
    expect(data.templates[0].values).toEqual({ title: 'T', text: 'X' });
  });
});
