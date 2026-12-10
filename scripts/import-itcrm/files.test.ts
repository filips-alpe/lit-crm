import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fileRef, mimeFor, planFiles, scanFiles, tagRect, type FileEntry } from './files';
import type { ItcrmPhotoTag } from './source';

const entry = (rel: string, size = 10): FileEntry => ({
  rel,
  abs: `/x/${rel}`,
  size,
  mtime: new Date('2024-05-06T07:08:09Z'),
});
const tag = (id: number, photoId: number, over: Partial<ItcrmPhotoTag> = {}): ItcrmPhotoTag => ({
  id,
  photoId,
  x: 80,
  y: 60,
  width: 160,
  height: 120,
  message: 'look',
  ...over,
});
const input = (entries: FileEntry[], tags: ItcrmPhotoTag[] = []) => ({
  entries,
  orders: new Map([
    [1, 'P1'],
    [2, 'Alpha'],
  ]),
  data: new Map<number, 'ACTIVE' | 'INACTIVE' | 'TEMPLATE'>([
    [5, 'ACTIVE'],
    [6, 'TEMPLATE'],
  ]),
  tags,
});

describe('mimeFor', () => {
  it('maps allowed extensions case-insensitively and refuses the rest', () => {
    expect(mimeFor('a.JPG')).toBe('image/jpeg');
    expect(mimeFor('a/b.pdf')).toBe('application/pdf');
    expect(mimeFor('a.html')).toBeNull();
    expect(mimeFor('a.exe')).toBeNull();
    expect(mimeFor('noext')).toBeNull();
    expect(mimeFor('.jpg')).toBeNull();
  });
});

describe('tagRect', () => {
  it('turns pixels on the 800x600 box into fractions', () => {
    const r = tagRect({ x: 80, y: 60, width: 160, height: 120 });
    expect(r?.x).toBeCloseTo(0.1, 9);
    expect(r?.y).toBeCloseTo(0.1, 9);
    expect(r?.width).toBeCloseTo(0.2, 9);
    expect(r?.height).toBeCloseTo(0.2, 9);
  });
  it('clips to the box and drops empty or outside tags', () => {
    expect(tagRect({ x: 700, y: 500, width: 400, height: 400 })).toEqual({
      x: 0.875,
      y: 500 / 600,
      width: 0.125,
      height: 1 - 500 / 600,
    });
    expect(tagRect({ x: 900, y: 10, width: 20, height: 20 })).toBeNull();
    expect(tagRect({ x: 10, y: 10, width: 0, height: 20 })).toBeNull();
    expect(tagRect({ x: Number.NaN, y: 10, width: 5, height: 5 })).toBeNull();
  });
});

describe('planFiles', () => {
  it('classifies row images and project files at any depth', () => {
    const p = planFiles(
      input([entry('P1/sub/deep/a.pdf'), entry('rindubildes/5.jpg'), entry('alpha/b.png')]),
    );
    expect(p.files.map((f) => [f.kind, f.ref])).toEqual([
      ['project-file', fileRef('P1/sub/deep/a.pdf')],
      ['row-image', fileRef('rindubildes/5.jpg')],
      ['project-file', fileRef('alpha/b.png')],
    ]);
    expect(p.files[2]).toMatchObject({ orderCode: 'Alpha', orderId: 2, name: 'b.png' });
    expect(p.stats).toMatchObject({ scanned: 3, rowImages: 1, projectFiles: 2 });
  });

  it('skips hidden, trash, top-level, unknown folders, not-imported and template images', () => {
    const p = planFiles(
      input([
        entry('P1/.DS_Store'),
        entry('-atkritne/P1/x.pdf'),
        entry('top.pdf'),
        entry('Nope/x.pdf'),
        entry('rindubildes/99.jpg'),
        entry('rindubildes/6.jpg'),
        entry('rindubildes/abc.jpg'),
      ]),
    );
    expect(p.files).toEqual([]);
    expect(p.skipped.map((s) => s.reason)).toEqual([
      'hidden',
      'itcrm trash',
      'not in a folder',
      'folder is not an imported order code',
      'Data #99 not imported',
      'Data #6 is a template',
      'not a row image name',
    ]);
    expect(p.anomalies).toEqual([]);
  });

  it('skips files the app refuses and reports a bad-file anomaly', () => {
    const p = planFiles(
      input([entry('P1/a.exe'), entry('P1/empty.pdf', 0), entry('P1/big.pdf', 21 * 1024 * 1024)]),
    );
    expect(p.files).toEqual([]);
    expect(p.skipped.map((s) => s.reason)).toEqual(['type not allowed', 'empty', 'over 20 MB']);
    expect(p.anomalies.map((a) => a.kind)).toEqual(['bad-file', 'bad-file', 'bad-file']);
  });

  it('plans tags on their image and reports bad tags and tags without an image', () => {
    const p = planFiles(
      input(
        [entry('rindubildes/5.jpg')],
        [
          tag(1, 5),
          tag(2, 5, { message: '  ' }),
          tag(3, 5, { x: 5000 }),
          tag(4, 77),
          tag(5, 5, { message: 'm'.repeat(600) }),
        ],
      ),
    );
    const f = p.files[0];
    expect(f.kind === 'row-image' && f.tags.map((t) => t.message.length)).toEqual([4, 500]);
    expect(p.stats).toMatchObject({ tagsRead: 5, tagsPlanned: 2, tagsSkipped: 3 });
    expect(p.anomalies.map((a) => a.kind)).toEqual(['bad-tag', 'bad-tag', 'bad-tag']);
  });
});

describe('scanFiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'itcrm-files-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  it('lists regular files recursively, sorted, with mtime, ignoring symlinks', async () => {
    mkdirSync(join(root, 'P1', 'sub'), { recursive: true });
    mkdirSync(join(root, 'rindubildes'));
    writeFileSync(join(root, 'P1', 'sub', 'b.txt'), 'bb');
    writeFileSync(join(root, 'P1', 'a.txt'), 'a');
    writeFileSync(join(root, 'rindubildes', '1.jpg'), 'x');
    symlinkSync(join(root, 'P1', 'a.txt'), join(root, 'P1', 'link.txt'));
    const when = new Date('2022-02-03T04:05:06Z');
    utimesSync(join(root, 'P1', 'a.txt'), when, when);
    const got = await scanFiles(root);
    expect(got.map((e) => e.rel)).toEqual(['P1/a.txt', 'P1/sub/b.txt', 'rindubildes/1.jpg']);
    expect(got[0]).toMatchObject({ size: 1, abs: join(root, 'P1', 'a.txt') });
    expect(got[0].mtime.toISOString()).toBe(when.toISOString());
  });
});
