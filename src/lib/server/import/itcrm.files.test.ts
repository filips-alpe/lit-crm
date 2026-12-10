/**
 * LIT-35 step 21: `--files` import and the verification report on a real Postgres, with a
 * synthetic source, a temp files directory and a temp-dir local storage.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseFileMeta } from '$lib/files/meta';
import { LocalFileStorage } from '$lib/files/storage/local.server';
import { planFiles, scanFiles } from '../../../../scripts/import-itcrm/files';
import { ImportFailedError, importEntities } from '../../../../scripts/import-itcrm/importEntities';
import { importFiles } from '../../../../scripts/import-itcrm/importFiles';
import { planImport, type ImportPlan } from '../../../../scripts/import-itcrm/plan';
import type { ItcrmSource } from '../../../../scripts/import-itcrm/source';
import { connectTarget, readTargetSnapshot } from '../../../../scripts/import-itcrm/target';
import { base, data, user } from '../../../../scripts/import-itcrm/testSource';
import { formatVerify, verifyImport } from '../../../../scripts/import-itcrm/verify';

const db = connectTarget(process.env.DATABASE_URL as string);
afterAll(() => db.$disconnect());

const tmp = mkdtempSync(join(tmpdir(), 'itcrm-files-test-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let filesDir = '';
let storeDir = '';
let storage: LocalFileStorage;
let jpeg: Buffer;

beforeAll(async () => {
  jpeg = await sharp({
    create: { width: 40, height: 30, channels: 3, background: '#336699' },
  })
    .jpeg()
    .toBuffer();
});

beforeEach(async () => {
  await db.$executeRaw`SELECT lit_seed_system_types()`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  filesDir = mkdtempSync(join(tmp, 'src-'));
  storeDir = mkdtempSync(join(tmp, 'store-'));
  storage = new LocalFileStorage(storeDir);
  mkdirSync(join(filesDir, 'rindubildes'));
  mkdirSync(join(filesDir, 'P1', 'sub'), { recursive: true });
  mkdirSync(join(filesDir, '-atkritne'));
  mkdirSync(join(filesDir, 'Unknown'));
  writeFileSync(join(filesDir, 'rindubildes', '1.jpg'), jpeg);
  writeFileSync(join(filesDir, 'P1', 'sub', 'doc.pdf'), '%PDF-1.4 test');
  writeFileSync(join(filesDir, '-atkritne', 'gone.pdf'), '%PDF-1.4 trash');
  writeFileSync(join(filesDir, 'Unknown', 'x.pdf'), '%PDF-1.4 unknown');
});

function source(): ItcrmSource {
  return base({
    users: [user(1, 'Admin')],
    data: [data(1, { textOrder: 'Row', orderId: 1, sum: 10 }), data(2, { sum: 5 })],
    photoTagger: [
      { id: 1, photoId: 1, x: 80, y: 60, width: 160, height: 120, message: 'here' },
      { id: 2, photoId: 1, x: 0, y: 0, width: 0, height: 0, message: 'empty' },
    ],
  });
}

async function setup(src: ItcrmSource) {
  const plan = planImport(src, await readTargetSnapshot(db), { admin: 'ADMIN' });
  const results = await importEntities(db, src, plan, { admin: 'ADMIN' });
  return { plan, results };
}

async function filesPlanFor(src: ItcrmSource, plan: ImportPlan) {
  return planFiles({
    entries: await scanFiles(filesDir),
    orders: new Map(
      src.orders.filter((o) => plan.imported.orders.has(o.id)).map((o) => [o.id, o.code]),
    ),
    data: plan.imported.data,
    tags: src.photoTagger,
  });
}

const blobs = () =>
  readdirSync(storeDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile());

describe('importFiles', () => {
  it('attaches the row image (primary, annotations) and links the project file; re-run creates 0', async () => {
    const src = source();
    const { plan, results } = await setup(src);
    const fp = await filesPlanFor(src, plan);
    expect(fp.files.map((f) => f.kind).sort()).toEqual(['project-file', 'row-image']);
    expect(fp.skipped.map((s) => s.reason).sort()).toEqual([
      'folder is not an imported order code',
      'itcrm trash',
    ]);

    const res = await importFiles(db, storage, fp, { done: results });
    expect(res).toMatchObject({
      created: 2,
      rowImages: 1,
      projectFiles: 1,
      annotations: 1,
      alreadyThere: 0,
    });

    const row = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:file:rindubildes/1.jpg' } },
    });
    const parent = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:Data:1' } },
    });
    expect(row.recordId).toBe(parent.id);
    expect(row.unit).toBe('image/jpeg');
    expect(row.creatorId).toBeNull();
    const meta = parseFileMeta(row.text);
    expect(meta?.primary).toBe(true);
    expect(meta?.thumbKey).toBeTruthy();
    expect(meta?.annotations).toHaveLength(1);
    expect(meta?.annotations?.[0]).toMatchObject({ message: 'here', authorId: null });
    expect(meta?.annotations?.[0].x).toBeCloseTo(0.1, 6);

    const proj = await db.record.findFirstOrThrow({
      where: { references: { has: 'itcrm:file:P1/sub/doc.pdf' } },
      include: { projects: { include: { project: true } } },
    });
    expect(proj.recordId).toBeNull();
    expect(proj.projects.map((p) => p.project.code)).toEqual(['P1']);
    expect(blobs()).toHaveLength(6); // image, thumbnail, pdf, each with a sidecar

    const again = await importFiles(db, storage, await filesPlanFor(src, plan), { done: [] });
    expect(again).toMatchObject({ created: 0, alreadyThere: 2 });
    expect(blobs()).toHaveLength(6);
    expect(await db.record.count({ where: { type: { code: 'file' } } })).toBe(2);
  });

  it('rolls back and leaves no blobs when the batch fails', async () => {
    const src = source();
    const { plan, results } = await setup(src);
    const fp = await filesPlanFor(src, plan);
    await expect(
      importFiles(db, storage, fp, {
        done: results,
        onBatch: (ops) => {
          ops.push(db.$executeRaw`SELECT 1/0`);
        },
      }),
    ).rejects.toBeInstanceOf(ImportFailedError);
    expect(await db.record.count({ where: { type: { code: 'file' } } })).toBe(0);
    expect(blobs()).toHaveLength(0);
  });

  it('reports files whose record or project is missing as noTarget', async () => {
    const src = source();
    const { plan, results } = await setup(src);
    const fp = await filesPlanFor(src, plan);
    await db.record.deleteMany({ where: { references: { has: 'itcrm:Data:1' } } });
    const res = await importFiles(db, storage, fp, { done: results });
    expect(res.noTarget).toEqual(['rindubildes/1.jpg']);
    expect(res.created).toBe(1);
  });
});

describe('verifyImport', () => {
  it('is ok after the import and reports a mismatch after tampering a sum', async () => {
    const src = source();
    const { plan, results } = await setup(src);
    const fp = await filesPlanFor(src, plan);
    const res = await importFiles(db, storage, fp, { done: results });
    const expectedFiles = fp.files.length - res.noTarget.length;

    const ok = await verifyImport(db, src, plan, expectedFiles);
    expect(ok.ok).toBe(true);
    expect(ok.counts.find((c) => c.table === 'Files')).toMatchObject({ expected: 2, actual: 2 });
    expect(formatVerify(ok)).toMatch(/Verification: OK/);

    await db.$executeRaw`UPDATE lit_record SET sum = sum + 3 WHERE ${'itcrm:Data:1'} = ANY("references")`;
    const bad = await verifyImport(db, src, plan, expectedFiles);
    expect(bad.ok).toBe(false);
    expect(bad.sums.some((s) => s.field === 'Sum' && !s.ok)).toBe(true);
    expect(formatVerify(bad)).toMatch(/MISMATCH/);
  });
});
