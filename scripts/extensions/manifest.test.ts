import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installExtension } from './lib';
import {
  codeloadUrl,
  isGitSource,
  parseManifest,
  planSource,
  syncManifest,
  writeSyncIgnore,
} from './manifest';

const SHA = '85d7a5b8701c605827390c1db691e8c6f1e0d21b';

describe('parseManifest', () => {
  it('reads local and pinned git entries', () => {
    const text = JSON.stringify({
      extensions: [
        { source: './extensions/mine' },
        { source: 'https://github.com/o/r', path: 'extension', ref: SHA },
      ],
    });
    expect(parseManifest(text)).toEqual([
      { source: './extensions/mine' },
      { source: 'https://github.com/o/r', path: 'extension', ref: SHA },
    ]);
  });

  it('accepts an empty list', () => {
    expect(parseManifest('{"extensions":[]}')).toEqual([]);
  });

  it('refuses a git source without a full commit sha', () => {
    for (const ref of [undefined, 'main', 'v1.0.0', SHA.slice(0, 12)]) {
      const text = JSON.stringify({ extensions: [{ source: 'https://x.org/r.git', ref }] });
      expect(() => parseManifest(text)).toThrow(/full commit sha/);
    }
  });

  it('refuses a ref on a local source', () => {
    const text = JSON.stringify({ extensions: [{ source: '../mine', ref: SHA }] });
    expect(() => parseManifest(text)).toThrow(/only for git sources/);
  });

  it('refuses malformed files and entries, naming the file', () => {
    expect(() => parseManifest('{', 'm.json')).toThrow(/m\.json/);
    expect(() => parseManifest('[]')).toThrow(/"extensions" array/);
    expect(() => parseManifest('{"extensions":[{}]}')).toThrow(/source/);
    expect(() => parseManifest('{"extensions":[{"source":"-u"}]}')).toThrow(/Invalid source/);
    expect(() => parseManifest('{"extensions":[{"source":"a","path":3}]}')).toThrow(/path/);
    expect(() => parseManifest('{"extensions":[{"source":"a","extra":1}]}')).toThrow(/extra/);
  });
});

describe('sources', () => {
  it('tells git URLs from local paths', () => {
    expect(isGitSource('https://github.com/o/r')).toBe(true);
    expect(isGitSource('git@github.com:o/r.git')).toBe(true);
    expect(isGitSource('file:///tmp/r')).toBe(true);
    expect(isGitSource('../r')).toBe(false);
  });

  it('uses the codeload tarball for github.com only', () => {
    expect(codeloadUrl('https://github.com/o/r', SHA)).toBe(
      `https://codeload.github.com/o/r/tar.gz/${SHA}`,
    );
    expect(codeloadUrl('https://github.com/o/r.git', SHA)).toBe(
      `https://codeload.github.com/o/r/tar.gz/${SHA}`,
    );
    expect(codeloadUrl('https://gitlab.com/o/r', SHA)).toBeNull();
    expect(codeloadUrl('git@github.com:o/r.git', SHA)).toBeNull();
  });

  it('plans local paths relative to the app, tarballs and git fetches', () => {
    expect(planSource({ source: 'ext/a' }, '/app')).toEqual({ kind: 'local', dir: '/app/ext/a' });
    expect(planSource({ source: 'https://github.com/o/r', ref: SHA }, '/app')).toEqual({
      kind: 'tarball',
      url: `https://codeload.github.com/o/r/tar.gz/${SHA}`,
    });
    expect(planSource({ source: 'file:///r', ref: SHA }, '/app')).toEqual({
      kind: 'git',
      url: 'file:///r',
      sha: SHA,
    });
  });
});

describe('syncManifest', () => {
  let work: string;
  let app: string;
  let root: string;

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  function write(dir: string, files: Record<string, string>): void {
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(join(dir, rel, '..'), { recursive: true });
      writeFileSync(join(dir, rel), body);
    }
  }

  /** A git repo with the extension in `extension/`; returns [url, first sha, second sha]. */
  function fixtureRepo(): [string, string, string] {
    const repo = join(work, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q');
    git(repo, 'config', 'user.email', 't@t');
    git(repo, 'config', 'user.name', 't');
    write(repo, { 'extension/extension.json': '{"id":"remote"}', 'extension/nav.ts': '// v1' });
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'v1');
    const first = git(repo, 'rev-parse', 'HEAD');
    write(repo, { 'extension/nav.ts': '// v2' });
    git(repo, 'commit', '-qam', 'v2');
    return [`file://${repo}`, first, git(repo, 'rev-parse', 'HEAD')];
  }

  const install = (dir: string) => installExtension(dir, root, { force: true }).id;

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'ext-sync-'));
    app = join(work, 'app');
    root = join(app, 'src/extensions');
    mkdirSync(root, { recursive: true });
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('installs a git entry at its pinned sha, not the branch tip', async () => {
    const [url, first] = fixtureRepo();
    const result = await syncManifest([{ source: url, path: 'extension', ref: first }], {
      appDir: app,
      root,
      install,
    });
    expect(result).toEqual({ installed: ['remote'], inPlace: [] });
    expect(readFileSync(join(root, 'remote/nav.ts'), 'utf8')).toBe('// v1');
  });

  it('refuses a sha the repo does not have, installing nothing', async () => {
    const [url] = fixtureRepo();
    await expect(
      syncManifest([{ source: url, ref: 'f'.repeat(40) }], { appDir: app, root, install }),
    ).rejects.toThrow();
    expect(existsSync(join(root, 'remote'))).toBe(false);
  });

  it('installs a local path, skips one already in place, and re-syncs idempotently', async () => {
    write(app, { 'exts/loc/extension.json': '{"id":"loc"}', 'exts/loc/nav.ts': '' });
    write(root, { 'here/nav.ts': '' });
    const entries = [{ source: 'exts/loc' }, { source: 'src/extensions/here' }];
    const opts = { appDir: app, root, install };
    expect(await syncManifest(entries, opts)).toEqual({ installed: ['loc'], inPlace: ['here'] });
    expect(await syncManifest(entries, opts)).toEqual({ installed: ['loc'], inPlace: ['here'] });
    expect(existsSync(join(root, 'loc/nav.ts'))).toBe(true);
    expect(existsSync(join(root, 'here/nav.ts'))).toBe(true);
  });
});

describe('writeSyncIgnore', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ext-ignore-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('ignores the synced ids and itself, and only them', () => {
    writeSyncIgnore(dir, ['franklin', 'b']);
    const lines = readFileSync(join(dir, '.gitignore'), 'utf8').split('\n');
    expect(lines.filter((l) => l && !l.startsWith('#'))).toEqual([
      '/.gitignore',
      '/b/',
      '/franklin/',
    ]);
  });

  it('removes the file when nothing was synced, and skips a missing folder', () => {
    writeSyncIgnore(dir, ['a']);
    writeSyncIgnore(dir, []);
    expect(existsSync(join(dir, '.gitignore'))).toBe(false);
    expect(() => writeSyncIgnore(join(dir, 'missing'), ['a'])).not.toThrow();
    expect(existsSync(join(dir, 'missing'))).toBe(false);
  });
});
