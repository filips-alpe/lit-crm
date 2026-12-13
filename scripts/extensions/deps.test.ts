import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bunAddCommands, listedPackages, planDependencies, readDependencies } from './deps';

let dir: string;
const manifest = (body: unknown) =>
  writeFileSync(join(dir, 'extension.json'), JSON.stringify(body));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ext-deps-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('readDependencies', () => {
  it('reads exact dependencies and devDependencies', () => {
    manifest({
      id: 'clio',
      dependencies: { 'date-fns': '4.1.0', '@scope/pkg': '1.0.0-beta.2' },
      devDependencies: { '@types/x': '2.0.1' },
    });
    expect(readDependencies(dir)).toEqual({
      dependencies: { 'date-fns': '4.1.0', '@scope/pkg': '1.0.0-beta.2' },
      devDependencies: { '@types/x': '2.0.1' },
    });
  });

  it('is empty without a manifest or without dependency fields', () => {
    expect(readDependencies(dir)).toEqual({ dependencies: {}, devDependencies: {} });
    manifest({ id: 'clio' });
    expect(readDependencies(dir)).toEqual({ dependencies: {}, devDependencies: {} });
  });

  it('refuses ranges, tags and urls, naming each', () => {
    manifest({
      id: 'clio',
      dependencies: { a: '^1.2.3', b: '~1.0.0', c: 'latest', d: '1.x' },
      devDependencies: { e: 'github:o/r', f: '>=2.0.0' },
    });
    expect(() => readDependencies(dir)).toThrow(
      /exact versions.*a@\^1\.2\.3.*b@~1\.0\.0.*c@latest.*d@1\.x.*e@github:o\/r.*f@>=2\.0\.0/s,
    );
  });

  it('refuses invalid package names (no argv injection) and non-object fields', () => {
    manifest({ id: 'clio', dependencies: { '--global': '1.0.0' } });
    expect(() => readDependencies(dir)).toThrow(/Invalid package name "--global"/);
    manifest({ id: 'clio', dependencies: ['a@1.0.0'] });
    expect(() => readDependencies(dir)).toThrow(/"dependencies" must be an object/);
  });

  it('refuses a package listed in both fields', () => {
    manifest({ id: 'clio', dependencies: { a: '1.0.0' }, devDependencies: { a: '1.0.0' } });
    expect(() => readDependencies(dir)).toThrow(/"a" is in both/);
  });
});

describe('planDependencies', () => {
  const core = {
    dependencies: { pg: '^8.16.0', zod: '4.1.0' },
    devDependencies: { vitest: '^4.1.6' },
  };

  it('adds packages core does not list, keeps exact matches, reports conflicts', () => {
    const plan = planDependencies(
      {
        dependencies: { 'date-fns': '4.1.0', zod: '4.1.0', pg: '8.17.0' },
        devDependencies: { '@types/x': '2.0.1', vitest: '4.1.6' },
      },
      core,
    );
    expect(plan.add).toEqual(['date-fns@4.1.0']);
    expect(plan.addDev).toEqual(['@types/x@2.0.1']);
    expect(plan.kept).toEqual(['zod@4.1.0']);
    expect(plan.conflicts).toEqual([
      'pg: extension wants 8.17.0, core pins ^8.16.0 (core kept)',
      'vitest: extension wants 4.1.6, core pins ^4.1.6 (core kept)',
    ]);
  });

  it('is empty when the extension lists nothing', () => {
    expect(planDependencies({ dependencies: {}, devDependencies: {} }, core)).toEqual({
      add: [],
      addDev: [],
      kept: [],
      conflicts: [],
    });
  });
});

describe('bunAddCommands', () => {
  it('adds exact, dev separately, skipping empty groups', () => {
    expect(
      bunAddCommands({ add: ['a@1.0.0', 'b@2.0.0'], addDev: ['c@3.0.0'], kept: [], conflicts: [] }),
    ).toEqual([
      ['add', '--exact', 'a@1.0.0', 'b@2.0.0'],
      ['add', '--exact', '--dev', 'c@3.0.0'],
    ]);
    expect(bunAddCommands({ add: [], addDev: ['c@3.0.0'], kept: [], conflicts: [] })).toEqual([
      ['add', '--exact', '--dev', 'c@3.0.0'],
    ]);
    expect(bunAddCommands({ add: [], addDev: [], kept: [], conflicts: [] })).toEqual([]);
  });
});

describe('listedPackages', () => {
  it('names every package the installed manifest lists', () => {
    manifest({ id: 'clio', dependencies: { a: '1.0.0' }, devDependencies: { b: '2.0.0' } });
    expect(listedPackages(dir)).toEqual(['a', 'b']);
  });

  it('is empty for a manifest without dependencies, or none at all', () => {
    expect(listedPackages(dir)).toEqual([]);
  });
});
