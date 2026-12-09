import { describe, expect, it } from 'vitest';
import { prisma, prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { addType } from '$lib/server/repos/types';
import { createRecord, getRecordById } from '$lib/server/repos/records';
import { actions, load } from './+page.server';
import { recordVersion } from '$lib/recordMerge';

const textLayout = {
  fields: [
    { id: 't', label: 'Title', kind: 'text' as const, writeTo: 'title' },
    { id: 'b', label: 'Body', kind: 'text' as const, writeTo: 'text' },
  ],
};

const letterLayout = {
  fields: [
    { id: 't', label: 'Title', kind: 'text' as const, writeTo: 'title' },
    { id: 'b', label: 'Body', kind: 'text' as const, writeTo: 'text' },
    { id: 'fg', label: 'From coords', kind: 'location' as const, writeTo: 'fromGeo' },
  ],
};

async function makeUser() {
  return prisma.user.create({
    data: { username: `u-${Date.now()}-${Math.random()}`, name: 'Tester' },
  });
}

function loadEvent(url: string, id: string, user: { id: string }) {
  return { url: new URL(url, 'http://localhost'), params: { id }, locals: { user } } as never;
}

async function versionOf(id: string): Promise<string> {
  const row = await prismaOwner.record.findUniqueOrThrow({ where: { id } });
  return recordVersion(row.updatedAt);
}

function postEvent(url: string, id: string, user: { id: string }, form: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(form)) fd.set(k, v);
  return {
    url: new URL(url, 'http://localhost'),
    params: { id },
    locals: { user },
    request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
  } as never;
}

describe('/data/[id] load', () => {
  it('404s for an unknown record', async () => {
    const user = await makeUser();
    await expect(load(loadEvent('/data/nope', 'nope', user))).rejects.toMatchObject({
      status: 404,
    });
  });

  it('ships the record history, newest first, for the signed-in user', async () => {
    const admin = await prismaOwner.user.create({
      data: { username: `h-${Date.now()}`, name: 'Hist', isAdmin: true },
    });
    const type = await addType({ code: 'HIST', layout: textLayout });
    const rec = await createRecord({ typeId: type.id, note: 'n' });
    await runAs(admin.id, async () => {
      await prisma.record.update({ where: { id: rec.id }, data: { title: 'one' } });
      await prisma.record.update({ where: { id: rec.id }, data: { title: 'two' } });
      const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, admin))) as {
        history: { entries: { action: string; actorName: string; values: unknown }[] };
      };
      expect(data.history.entries.map((e) => [e.action, e.actorName, e.values])).toEqual([
        ['UPDATE', 'Hist', { title: 'two' }],
        ['UPDATE', 'Hist', { title: 'one' }],
      ]);
    });
  });

  it('seeds the edit form from the record values', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L1', layout: textLayout });
    const rec = await createRecord({ typeId: type.id, note: 'n' });
    await prisma.record.update({
      where: { id: rec.id },
      data: { title: 'Seeded', text: 'Body here' },
    });

    const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, user))) as {
      form: { data: { title: string; text: string } };
      type: { id: string };
    };
    expect(data.type.id).toBe(type.id);
    expect(data.form.data.title).toBe('Seeded');
    expect(data.form.data.text).toBe('Body here');
  });

  it('ships labels only for the relations the record already holds, not the whole lists', async () => {
    const user = await makeUser();
    const bystander = await makeUser();
    const type = await addType({
      code: 'DOPTS',
      layout: {
        fields: [
          { id: 'a', label: 'Author', kind: 'user', writeTo: 'creatorId' },
          { id: 'r', label: 'Replies to', kind: 'record', writeTo: 'recordId' },
        ],
      },
    });
    const other = await createRecord({ typeId: type.id, note: 'other' });
    const unrelated = await createRecord({ typeId: type.id, note: 'unrelated' });
    const rec = await createRecord({
      typeId: type.id,
      note: 'self',
      creatorId: user.id,
      recordId: other.id,
    });

    const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, user))) as {
      options: {
        users: { id: string }[];
        records: { id: string }[];
        excludeRecordId: string;
      };
    };
    expect(data.options.users.map((u) => u.id)).toEqual([user.id]);
    expect(data.options.users.map((u) => u.id)).not.toContain(bystander.id);
    expect(data.options.records.map((r) => r.id)).toEqual([other.id]);
    expect(data.options.records.map((r) => r.id)).not.toContain(unrelated.id);
    expect(data.options.excludeRecordId).toBe(rec.id);
  });

  it('seeds projectIds from the record’s project membership', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'PSEED', layout: textLayout });
    const p1 = await prisma.project.create({
      data: { code: `ps-${Date.now()}-${Math.random()}` },
    });
    const rec = await createRecord({ typeId: type.id, note: 'n', projectIds: [p1.id] });

    const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, user))) as {
      form: { data: { projectIds: string[] } };
    };
    expect(data.form.data.projectIds).toEqual([p1.id]);
  });

  it('returns the correspondence thread (from↔to stack) for a letter', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L2', layout: textLayout });
    // A Franklin↔Collinson thread (both directions) plus an unrelated letter.
    const l1 = await createRecord({ typeId: type.id, note: '1' });
    const l2 = await createRecord({ typeId: type.id, note: '2' });
    const l3 = await createRecord({ typeId: type.id, note: '3' });
    const other = await createRecord({ typeId: type.id, note: 'x' });
    await prisma.record.update({
      where: { id: l1.id },
      data: { from: 'Franklin', to: 'Collinson', createdAt: new Date('2026-01-01T00:00:00Z') },
    });
    await prisma.record.update({
      where: { id: l2.id },
      data: { from: 'Collinson', to: 'Franklin', createdAt: new Date('2026-02-01T00:00:00Z') },
    });
    await prisma.record.update({
      where: { id: l3.id },
      data: { from: 'Franklin', to: 'Collinson', createdAt: new Date('2026-03-01T00:00:00Z') },
    });
    await prisma.record.update({
      where: { id: other.id },
      data: { from: 'Franklin', to: 'Hume' },
    });

    const data = (await load(loadEvent(`/data/${l2.id}`, l2.id, user))) as {
      thread: { prevId: string | null; nextId: string | null; position: number; total: number };
    };
    expect(data.thread).toEqual({ prevId: l1.id, nextId: l3.id, position: 2, total: 3 });
  });

  it('returns the plottable correspondence (geo-bearing letters of the type) for a located type', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L2c', layout: letterLayout });
    const here = await createRecord({ typeId: type.id, note: 'here' });
    const other = await createRecord({ typeId: type.id, note: 'other' });
    const noGeo = await createRecord({ typeId: type.id, note: 'no-geo' });
    await prisma.record.update({ where: { id: here.id }, data: { fromGeo: '51.5,-0.1' } });
    await prisma.record.update({ where: { id: other.id }, data: { fromGeo: '40,-75' } });

    const data = (await load(loadEvent(`/data/${here.id}`, here.id, user))) as {
      letters: { id: string }[];
    };
    const ids = data.letters.map((l) => l.id);
    expect(ids).toContain(here.id);
    expect(ids).toContain(other.id);
    expect(ids).not.toContain(noGeo.id);
  });

  it('returns no map letters for a type without a location field', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L2d', layout: textLayout });
    const rec = await createRecord({ typeId: type.id, note: 'plain' });

    const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, user))) as {
      letters: unknown[];
    };
    expect(data.letters).toEqual([]);
  });

  it('returns an empty thread for a record without both endpoints', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L2b', layout: textLayout });
    const rec = await createRecord({ typeId: type.id, note: 'no-endpoints' });

    const data = (await load(loadEvent(`/data/${rec.id}`, rec.id, user))) as {
      thread: { prevId: string | null; nextId: string | null; position: number; total: number };
    };
    expect(data.thread).toEqual({ prevId: null, nextId: null, position: 0, total: 0 });
  });
});

describe('/data/[id] save action', () => {
  it('persists edited field values', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'L3', layout: textLayout });
    const rec = await createRecord({ typeId: type.id, note: 'n' });

    await actions.save(
      postEvent(`/data/${rec.id}`, rec.id, user, {
        title: 'Edited',
        text: 'New body',
        _version: await versionOf(rec.id),
      }),
    );

    const after = await getRecordById(rec.id);
    expect(after?.title).toBe('Edited');
    expect(after?.text).toBe('New body');
  });

  it('rejects an unknown or inactive project id with a 400 field error, not a 500', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'PJBAD', layout: textLayout });
    const inactive = await prisma.project.create({
      data: { code: `pi-${Date.now()}-${Math.random()}`, status: 'INACTIVE' },
    });
    const rec = await createRecord({ typeId: type.id, note: 'n' });

    for (const bad of ['no-such-project', inactive.id]) {
      const url = `/data/${rec.id}`;
      const fd = new FormData();
      fd.set('title', 'T');
      fd.set('_version', await versionOf(rec.id));
      fd.append('projectIds', bad);
      const result = (await actions.save({
        url: new URL(url, 'http://localhost'),
        params: { id: rec.id },
        locals: { user },
        request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
      } as never)) as { status: number; data: { form: { errors: { projectIds?: unknown } } } };
      expect(result.status).toBe(400);
      expect(result.data.form.errors.projectIds).toBeDefined();
    }
  });

  it("holds an edit to the type's project rule with a field error on projectIds", async () => {
    const user = await makeUser();
    const type = await addType({
      code: `RQE-${Date.now()}`,
      layout: { ...textLayout, projects: 'exactlyOne' },
    });
    const rec = await createRecord({ typeId: type.id, note: 'n' });
    const p = await prisma.project.create({
      data: { code: `rqe-${Date.now()}-${Math.random()}` },
    });

    const refused = (await actions.save(
      postEvent(`/data/${rec.id}`, rec.id, user, {
        title: 'No project',
        _version: await versionOf(rec.id),
      }),
    )) as { status: number; data: { form: { errors: { projectIds?: unknown } } } };
    expect(refused.status).toBe(400);
    expect(refused.data.form.errors.projectIds).toBeDefined();
    expect((await getRecordById(rec.id))?.title).not.toBe('No project');

    const url = `/data/${rec.id}`;
    const fd = new FormData();
    fd.set('title', 'One project');
    fd.set('_version', await versionOf(rec.id));
    fd.append('projectIds', p.id);
    await actions.save({
      url: new URL(url, 'http://localhost'),
      params: { id: rec.id },
      locals: { user },
      request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
    } as never);
    expect((await getRecordById(rec.id))?.title).toBe('One project');
  });

  it('replaces the project membership on save', async () => {
    const user = await makeUser();
    const type = await addType({ code: 'PJUPD', layout: textLayout });
    const p1 = await prisma.project.create({
      data: { code: `u1-${Date.now()}-${Math.random()}` },
    });
    const p2 = await prisma.project.create({
      data: { code: `u2-${Date.now()}-${Math.random()}` },
    });
    const rec = await createRecord({ typeId: type.id, note: 'n', projectIds: [p1.id] });

    const url = `/data/${rec.id}`;
    const fd = new FormData();
    fd.set('title', 'T');
    fd.set('_version', await versionOf(rec.id));
    fd.append('projectIds', p2.id);
    const event = {
      url: new URL(url, 'http://localhost'),
      params: { id: rec.id },
      locals: { user },
      request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
    } as never;
    await actions.save(event);

    const links = await prisma.projectRecord.findMany({ where: { recordId: rec.id } });
    expect(links.map((l) => l.projectId)).toEqual([p2.id]);
  });

  it('404s when saving an unknown record', async () => {
    const user = await makeUser();
    await expect(
      actions.save(postEvent('/data/nope', 'nope', user, { title: 'x' })),
    ).rejects.toMatchObject({ status: 404 });
  });

  describe('concurrent edits', () => {
    async function twoEditors(code: string) {
      const user = await makeUser();
      const type = await addType({ code, layout: textLayout });
      const rec = await createRecord({ typeId: type.id, title: 'A', text: 'x', note: 'n' });
      const version = await versionOf(rec.id);
      const base = JSON.stringify({ title: 'A', text: 'x' });
      return { user, rec, version, base };
    }

    it('refuses a save without a version token', async () => {
      const { user, rec } = await twoEditors('CE0');
      const result = (await actions.save(
        postEvent(`/data/${rec.id}`, rec.id, user, { title: 'B' }),
      )) as { status: number };
      expect(result.status).toBe(400);
      expect((await getRecordById(rec.id))?.title).toBe('A');
    });

    it('merges a stale save that touches different fields', async () => {
      const { user, rec, version, base } = await twoEditors('CE1');
      await actions.save(
        postEvent(`/data/${rec.id}`, rec.id, user, {
          title: 'A',
          text: 'theirs',
          _version: version,
          _base: base,
        }),
      );
      const result = (await actions.save(
        postEvent(`/data/${rec.id}`, rec.id, user, {
          title: 'mine',
          text: 'x',
          _version: version,
          _base: base,
        }),
      )) as { form: { message?: { saved?: boolean }; data: { text?: string; _version?: string } } };
      expect(result.form.message?.saved).toBe(true);
      const after = await getRecordById(rec.id);
      expect(after?.title).toBe('mine');
      expect(after?.text).toBe('theirs');
      // The returned form shows the merged record at its new version.
      expect(result.form.data.text).toBe('theirs');
      expect(result.form.data._version).toBe(await versionOf(rec.id));
    });

    it('answers 409 with both values for a clashing field and writes nothing', async () => {
      const { user, rec, version, base } = await twoEditors('CE2');
      await actions.save(
        postEvent(`/data/${rec.id}`, rec.id, user, {
          title: 'theirs',
          text: 'x',
          _version: version,
          _base: base,
        }),
      );
      const result = (await actions.save(
        postEvent(`/data/${rec.id}`, rec.id, user, {
          title: 'mine',
          text: 'typed',
          _version: version,
          _base: base,
        }),
      )) as {
        status: number;
        data: {
          form: {
            data: { title?: string; text?: string };
            message?: {
              conflict?: {
                deleted: boolean;
                version: string;
                fields: { field: string; label: string; current: unknown; incoming: unknown }[];
              };
            };
          };
        };
      };
      expect(result.status).toBe(409);
      const conflict = result.data.form.message?.conflict;
      expect(conflict?.deleted).toBe(false);
      expect(conflict?.version).toBe(await versionOf(rec.id));
      expect(conflict?.fields).toMatchObject([
        { field: 'title', label: 'Title', current: 'theirs', incoming: 'mine' },
      ]);
      // The typed input stays in the returned form; the database keeps the other editor's value.
      expect(result.data.form.data).toMatchObject({ title: 'mine', text: 'typed' });
      const after = await getRecordById(rec.id);
      expect(after?.title).toBe('theirs');
      expect(after?.text).toBe('x');
    });

    it('answers 409 on projectIds when both editors changed the projects', async () => {
      const user = await makeUser();
      const type = await addType({ code: 'CE4', layout: textLayout });
      const [p1, p2, p3] = await Promise.all(
        ['c1', 'c2', 'c3'].map((c) =>
          prisma.project.create({ data: { code: `${c}-${Date.now()}-${Math.random()}` } }),
        ),
      );
      const rec = await createRecord({ typeId: type.id, title: 'A', projectIds: [p1.id] });
      const version = await versionOf(rec.id);
      const base = JSON.stringify({ title: 'A', text: null, projectIds: [p1.id] });
      const post = (projectId: string) => {
        const url = `/data/${rec.id}`;
        const fd = new FormData();
        fd.set('title', 'A');
        fd.set('_version', version);
        fd.set('_base', base);
        fd.append('projectIds', projectId);
        return {
          url: new URL(url, 'http://localhost'),
          params: { id: rec.id },
          locals: { user },
          request: new Request('http://localhost' + url, { method: 'POST', body: fd }),
        } as never;
      };
      const first = (await actions.save(post(p2.id))) as {
        form: { data: { _base?: string } };
      };
      // The returned form's base carries the project ids the editor now sees.
      expect(JSON.parse(first.form.data._base ?? '{}').projectIds).toEqual([p2.id]);

      const result = (await actions.save(post(p3.id))) as {
        status: number;
        data: {
          form: {
            message?: {
              conflict?: {
                fields: { field: string; label: string; current: unknown; incoming: unknown }[];
              };
            };
          };
        };
      };
      expect(result.status).toBe(409);
      expect(result.data.form.message?.conflict?.fields).toMatchObject([
        { field: 'projectIds', label: 'Projects', current: [p2.id], incoming: [p3.id] },
      ]);
      const links = await prisma.projectRecord.findMany({ where: { recordId: rec.id } });
      expect(links.map((l) => l.projectId)).toEqual([p2.id]);
    });

    it('reports a deleted record as a conflict', async () => {
      const { user, rec, version, base } = await twoEditors('CE3');
      await prismaOwner.record.delete({ where: { id: rec.id } });
      await expect(
        actions.save(
          postEvent(`/data/${rec.id}`, rec.id, user, {
            title: 'mine',
            _version: version,
            _base: base,
          }),
        ),
      ).rejects.toMatchObject({ status: 404 });
    });
  });
});

describe('/data/[id] ?/template (LIT-29)', () => {
  it('saves the stored record as a template; a blank label is a 400', async () => {
    await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
    const user = await makeUser();
    const type = await addType({ code: `TPLSRC-${Date.now()}`, layout: textLayout });
    const rec = await runAs(user.id, () =>
      createRecord({ typeId: type.id, title: 'Weekly', text: 'Body', creatorId: user.id }),
    );
    const url = `/data/${rec.id}?/template`;
    const bad = (await runAs(user.id, async () =>
      actions.template(postEvent(url, rec.id, user, { label: '  ' })),
    )) as { status: number; data: { templateError: string } };
    expect(bad.status).toBe(400);
    expect(bad.data.templateError).toBe('label');
    const ok = (await runAs(user.id, async () =>
      actions.template(postEvent(url, rec.id, user, { label: 'My template' })),
    )) as { templateSaved: { label: string } };
    expect(ok.templateSaved.label).toBe('My template');
    const stored = await prismaOwner.record.findFirstOrThrow({
      where: { title: 'My template', type: { code: 'record-template' } },
    });
    expect(JSON.parse(stored.text ?? '{}')).toMatchObject({
      typeId: type.id,
      fields: { title: 'Weekly', text: 'Body' },
    });
  });
});
