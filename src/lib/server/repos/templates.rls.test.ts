import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prismaOwner } from '$lib/prisma';
import { runAs } from '$lib/server/db/context';
import { makeWorld, type World } from '$lib/server/db/rls.testutil';
import { RECORD_TEMPLATE_TYPE_CODE } from '$lib/records/templates';
import { loadDashboardData } from './dashboard';
import { listRecords, listRecordTotals } from './records';
import {
  listTemplatesForType,
  saveTemplate,
  TemplateLabelError,
  TemplateTargetError,
  templateTypeId,
  TemplateTypeMissingError,
} from './templates';

// Templates (LIT-29) are records of the built-in `record-template` type. alice saves one of
// the `note` type (title + sum); bob is an outsider until a grant shares it; dora reads R2
// through a hideAmounts grant; admin sees every record.
let w: World;
beforeEach(async () => {
  vi.stubEnv('LIT_DB_OWNER_FALLBACK', '');
  w = await makeWorld();
  await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
});
afterEach(() => vi.unstubAllEnvs());

const save = (uid: string, label = 'Weekly', values: Record<string, unknown> = {}) =>
  runAs(uid, () =>
    saveTemplate({
      label,
      typeId: w.type.id,
      values: { title: 'Prefilled', sum: 42, ...values },
      projectIds: [w.project.id],
    }),
  );
const labels = async (uid: string) =>
  runAs(uid, async () => (await listTemplatesForType(w.type.id)).map((t) => t.label));
const gatewaySees = async (uid: string, id: string) => {
  const [, , rows] = await prismaOwner.$transaction([
    prismaOwner.$executeRaw`SELECT set_config('app.user_id', ${uid}, true)`,
    prismaOwner.$executeRawUnsafe('SET LOCAL ROLE lit_gateway'),
    prismaOwner.$queryRaw<{ id: string }[]>`SELECT id FROM lit_record WHERE id = ${id}`,
  ]);
  return rows.length > 0;
};

describe('the built-in type', () => {
  it('is seeded by migration as a system type; seeding again is idempotent', async () => {
    const type = await prismaOwner.type.findUniqueOrThrow({
      where: { code: RECORD_TEMPLATE_TYPE_CODE },
    });
    expect(type.system).toBe(true);
    expect(type.layout).toMatchObject({
      fields: [
        { kind: 'text', writeTo: 'title', required: true },
        { kind: 'text', writeTo: 'text' },
      ],
    });
    await prismaOwner.$executeRawUnsafe('SELECT lit_seed_system_types()');
    expect(await prismaOwner.type.count({ where: { code: RECORD_TEMPLATE_TYPE_CODE } })).toBe(1);
    expect(await prismaOwner.type.count({ where: { code: 'saved-filter' } })).toBe(1);
  });

  it('a non-system type with the same code is not used', async () => {
    await prismaOwner.type.update({
      where: { code: RECORD_TEMPLATE_TYPE_CODE },
      data: { system: false },
    });
    await expect(runAs(w.alice.id, () => templateTypeId())).rejects.toBeInstanceOf(
      TemplateTypeMissingError,
    );
  });
});

describe('save and list', () => {
  it('stores label, snapshot and amounts apart; created by the acting user', async () => {
    const t = await save(w.alice.id, '  Weekly ');
    expect(t).toMatchObject({ label: 'Weekly', creatorId: w.alice.id });
    expect(t.snapshot).toEqual({
      typeId: w.type.id,
      fields: { title: 'Prefilled' },
      projectIds: [w.project.id],
    });
    expect(t.amounts.sum).toBe(42);
    const row = await prismaOwner.record.findUniqueOrThrow({
      where: { id: t.id },
      omit: { sum: false },
    });
    expect(row.title).toBe('Weekly');
    expect(Number(row.sum)).toBe(42);
    expect(row.text).not.toContain('42');
    expect(row.text).not.toContain('sum');
  });

  it('refuses a blank label, a system target and a missing target; skips required checks', async () => {
    await expect(save(w.alice.id, '  ')).rejects.toBeInstanceOf(TemplateLabelError);
    const sys = await prismaOwner.type.findUniqueOrThrow({ where: { code: 'saved-filter' } });
    await expect(
      runAs(w.alice.id, () => saveTemplate({ label: 'x', typeId: sys.id, values: {} })),
    ).rejects.toBeInstanceOf(TemplateTargetError);
    await expect(
      runAs(w.alice.id, () => saveTemplate({ label: 'x', typeId: 'nope', values: {} })),
    ).rejects.toBeInstanceOf(TemplateTargetError);
    const req = await prismaOwner.type.create({
      data: {
        code: 'req',
        layout: {
          fields: [{ id: 't', label: 'T', kind: 'text', writeTo: 'title', required: true }],
        },
      },
    });
    const t = await runAs(w.alice.id, () =>
      saveTemplate({ label: 'Empty', typeId: req.id, values: {} }),
    );
    expect(t.snapshot.fields).toEqual({});
  });

  it('lists by label (labels need not be unique), only for the target type, active only', async () => {
    await save(w.alice.id, 'b');
    await save(w.alice.id, 'a');
    await save(w.alice.id, 'a');
    const other = await prismaOwner.type.create({
      data: {
        code: 'other',
        layout: { fields: [{ id: 't', label: 'T', kind: 'text', writeTo: 'title' }] },
      },
    });
    await runAs(w.alice.id, () => saveTemplate({ label: 'o', typeId: other.id, values: {} }));
    expect(await labels(w.alice.id)).toEqual(['a', 'a', 'b']);
    await prismaOwner.record.updateMany({
      where: { title: 'b', type: { code: RECORD_TEMPLATE_TYPE_CODE } },
      data: { status: 'INACTIVE' },
    });
    expect(await labels(w.alice.id)).toEqual(['a', 'a']);
  });
});

describe('visibility (ordinary record rules)', () => {
  it('is private to its creator; admin sees it; nobody else; the gateway neither', async () => {
    const t = await save(w.alice.id);
    expect(await labels(w.alice.id)).toEqual(['Weekly']);
    expect(await labels(w.admin.id)).toEqual(['Weekly']);
    expect(await labels(w.bob.id)).toEqual([]);
    expect(await labels(w.dora.id)).toEqual([]);
    expect(await gatewaySees(w.bob.id, t.id)).toBe(false);
    expect(await gatewaySees(w.dora.id, t.id)).toBe(false);
  });

  it('is shared by a READ grant; a hideAmounts grant hides the amounts', async () => {
    const t = await save(w.alice.id);
    await prismaOwner.grant.create({
      data: { userId: w.bob.id, recordId: t.id, level: 'READ' },
    });
    await prismaOwner.grant.create({
      data: { userId: w.dora.id, recordId: t.id, level: 'READ', hideAmounts: true },
    });
    const [bobs] = await runAs(w.bob.id, () => listTemplatesForType(w.type.id));
    expect(bobs.amounts.sum).toBe(42);
    expect(bobs.amountsMasked).toBe(false);
    const [doras] = await runAs(w.dora.id, () => listTemplatesForType(w.type.id));
    expect(doras.label).toBe('Weekly');
    expect(doras.amounts).toEqual({ sum: null, hours: null, total: null });
    expect(doras.amountsMasked).toBe(true);
  });

  it('ownerId changes nothing: an owned template stays visible as before', async () => {
    const t = await save(w.alice.id);
    const before = [await labels(w.alice.id), await labels(w.bob.id), await labels(w.admin.id)];
    expect(before[0]).toEqual(['Weekly']);
    await prismaOwner.record.update({ where: { id: t.id }, data: { ownerId: w.bob.id } });
    expect([await labels(w.alice.id), await labels(w.bob.id), await labels(w.admin.id)]).toEqual(
      before,
    );
  });
});

describe('system exclusion', () => {
  it('stays out of the default list, totals and dashboard; the type filter lists it', async () => {
    const t = await save(w.alice.id);
    const def = await runAs(w.alice.id, () => listRecords());
    expect(def.rows.map((r) => r.id)).not.toContain(t.id);
    const totals = await runAs(w.alice.id, () => listRecordTotals());
    expect(totals.count).toBe(def.total);
    expect(totals.sum).toBe(100);

    const typeId = await runAs(w.alice.id, () => templateTypeId());
    const only = await runAs(w.alice.id, () => listRecords({ typeIds: [typeId] }));
    expect(only.rows.map((r) => r.id)).toEqual([t.id]);

    const dash = await runAs(w.alice.id, () =>
      loadDashboardData({
        id: w.alice.id,
        username: 'alice',
        name: 'ALICE',
        bio: null,
        color: w.alice.color,
        avatarSeed: null,
      }),
    );
    expect(JSON.stringify(dash)).not.toContain(t.id);
  });
});
