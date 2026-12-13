import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UpgradeConflict, upgrade } from './commands.ts';
import {
  type Options,
  type Run,
  UsageError,
  latestVersionTag,
  makeRunner,
  parseArgs,
  parseExt,
  scaffold,
} from './scaffold.ts';

const SHA = '85d7a5b8701c605827390c1db691e8c6f1e0d21b';
const DEMO = { source: 'https://github.com/o/seeds', path: 'extension', ref: SHA };

describe('parseArgs', () => {
  it('reads dir, ref, no-demo and repeated ext', () => {
    expect(parseArgs(['p', '--ref', 'v1.0.0', '--no-demo', '--ext', 'a', '--ext', 'b'])).toEqual({
      dir: 'p',
      ref: 'v1.0.0',
      demo: false,
      exts: ['a', 'b'],
    });
    expect(parseArgs(['p'])).toEqual({ dir: 'p', demo: true, exts: [] });
  });

  it('refuses missing dir, unknown flags, missing values and bad git exts', () => {
    expect(() => parseArgs([])).toThrow(/Missing <dir>/);
    expect(() => parseArgs(['p', '--demo'])).toThrow(/Unknown option --demo/);
    expect(() => parseArgs(['p', 'q'])).toThrow(/Unexpected argument q/);
    expect(() => parseArgs(['p', '--ref'])).toThrow(/--ref needs a value/);
    expect(() => parseArgs(['p', '--ext', '--no-demo'])).toThrow(/--ext needs a value/);
    expect(() => parseArgs(['p', '--ext', 'https://x.org/r.git'])).toThrow(UsageError);
  });
});

describe('parseExt', () => {
  it('writes local paths relative to the project', () => {
    expect(parseExt('../ext/mine', '/w/here', '/w/here/proj')).toEqual({
      source: '../../ext/mine',
    });
    expect(parseExt('/abs/ext', '/w', '/w/proj')).toEqual({ source: '../../abs/ext' });
  });

  it('reads a git url with a full sha and an optional subdir', () => {
    expect(parseExt(`https://github.com/o/r#${SHA}`, '/', '/p')).toEqual({
      source: 'https://github.com/o/r',
      ref: SHA,
    });
    expect(parseExt(`git@github.com:o/r.git#${SHA}:ext/a`, '/', '/p')).toEqual({
      source: 'git@github.com:o/r.git',
      ref: SHA,
      path: 'ext/a',
    });
  });

  it('refuses a git url without a full sha, and a sha on a local path', () => {
    expect(() => parseExt('https://x.org/r', '/', '/p')).toThrow(/needs #<full commit sha>/);
    expect(() => parseExt('https://x.org/r#main', '/', '/p')).toThrow(/not a full commit sha/);
    expect(() => parseExt(`https://x.org/r#${SHA.slice(0, 12)}`, '/', '/p')).toThrow(/full/);
    expect(() => parseExt(`./mine#${SHA}`, '/', '/p')).toThrow(/only for git URLs/);
  });
});

describe('latestVersionTag', () => {
  it('picks the highest plain version tag, numerically', () => {
    const out = [
      `${SHA}\trefs/tags/v0.9.0`,
      `${SHA}\trefs/tags/v0.10.0`,
      `${SHA}\trefs/tags/v0.10.0-rc.1`,
      `${SHA}\trefs/tags/backup/pre-rebase`,
      `${SHA}\trefs/tags/0.2.0`,
    ].join('\n');
    expect(latestVersionTag(out)).toBe('v0.10.0');
  });

  it('returns null when there is no version tag', () => {
    expect(latestVersionTag(`${SHA}\trefs/tags/backup/x\n`)).toBeNull();
    expect(latestVersionTag('')).toBeNull();
  });
});

describe('scaffold (local fixture repo)', () => {
  let tmp: string;
  let source: string;
  const commits: Record<string, string> = {};
  const run = makeRunner(true);
  const sh = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const write = (dir: string, files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  };
  const commit = (name: string) => {
    sh(source, 'add', '-A');
    sh(source, 'commit', '-q', '-m', name);
    commits[name] = sh(source, 'rev-parse', 'HEAD');
  };
  const make = (opts: Partial<Options> & { dir: string }) =>
    scaffold({ demo: true, exts: [], ...opts }, { source, cwd: tmp, run });

  beforeAll(() => {
    for (const k of ['AUTHOR', 'COMMITTER']) {
      process.env[`GIT_${k}_NAME`] = 'Test';
      process.env[`GIT_${k}_EMAIL`] = 'test@example.invalid';
    }
    tmp = mkdtempSync(join(tmpdir(), 'create-lit-crm-'));
    source = join(tmp, 'lit-crm');
    mkdirSync(source);
    sh(source, 'init', '-q', '-b', 'main');
    // A stand-in for lit-crm: `bun run ext sync` records its args and the manifest it saw.
    write(source, {
      'package.json': JSON.stringify({
        name: 'lit-crm',
        private: true,
        scripts: { ext: 'bun ext.ts' },
      }),
      'ext.ts': `import { readFileSync, writeFileSync } from 'node:fs';
writeFileSync('.synced', process.argv.slice(2).join(' ') + '\\n' + readFileSync('lit-crm.extensions.json', 'utf8'));\n`,
      '.gitignore': 'node_modules\n.env\n.synced\n',
      '.env.example': 'AUTH_SECRET=\n',
      'lit-crm.extensions.json': JSON.stringify({ extensions: [DEMO] }),
      VERSION: '0.1.0\n',
    });
    commit('v0.1.0');
    sh(source, 'tag', 'v0.1.0');
    write(source, { VERSION: '0.2.0\n' });
    commit('v0.2.0');
    sh(source, 'tag', '-a', 'v0.2.0', '-m', 'v0.2.0');
    write(source, { VERSION: 'main\n' });
    commit('main');
    sh(source, 'tag', 'backup/not-a-version');
  });

  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  it('starts from the latest version tag, with upstream as the parent commit', () => {
    const r = make({ dir: 'proj' });
    const dir = join(tmp, 'proj');
    expect(r).toMatchObject({ dir, ref: 'v0.2.0', sha: commits['v0.2.0'] });
    expect(readFileSync(join(dir, 'VERSION'), 'utf8')).toBe('0.2.0\n');
    expect(sh(dir, 'remote', 'get-url', 'upstream')).toBe(source);
    expect(sh(dir, 'branch', '--show-current')).toBe('main');
    expect(sh(dir, 'rev-parse', 'HEAD^')).toBe(commits['v0.2.0']);
    expect(sh(dir, 'log', '-1', '--format=%s')).toMatch(/from v0\.2\.0/);
    expect(sh(dir, 'status', '--porcelain')).toBe('');
    expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('AUTH_SECRET=\n');
    const manifest = JSON.parse(readFileSync(join(dir, 'lit-crm.extensions.json'), 'utf8'));
    expect(manifest).toEqual({ extensions: [DEMO] });
    const synced = readFileSync(join(dir, '.synced'), 'utf8');
    expect(synced.split('\n')[0]).toBe('sync');
    expect(JSON.parse(synced.slice(synced.indexOf('\n') + 1))).toEqual(manifest);
  });

  it('upgrades by a plain merge, since upstream is an ancestor', () => {
    const dir = join(tmp, 'proj');
    sh(dir, 'fetch', '-q', 'upstream', 'main');
    sh(dir, 'merge', '-q', '--no-edit', 'FETCH_HEAD');
    expect(readFileSync(join(dir, 'VERSION'), 'utf8')).toBe('main\n');
  });

  it('upgrade merges the latest tag with real git, and stops on a real conflict', () => {
    make({ dir: 'proj-up', ref: 'v0.1.0' });
    const dir = join(tmp, 'proj-up');
    const bun: string[] = [];
    const gitOnly: Run = (cmd, args, o) => {
      if (cmd === 'git') return run(cmd, args, o);
      bun.push([cmd, ...args].join(' '));
      return '';
    };
    expect(upgrade({}, { cwd: dir, run: gitOnly })).toMatchObject({
      ref: 'v0.2.0',
      merged: true,
    });
    expect(readFileSync(join(dir, 'VERSION'), 'utf8')).toBe('0.2.0\n');
    expect(bun).toEqual(['bun install', 'bun run ext sync', 'bun run check']);
    expect(upgrade({}, { cwd: dir, run: gitOnly }).merged).toBe(false);

    write(dir, { VERSION: 'edited by the project\n' });
    sh(dir, 'commit', '-qam', 'project edits a core file');
    expect(() => upgrade({ ref: 'main' }, { cwd: dir, run: gitOnly })).toThrow(UpgradeConflict);
    expect(sh(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('VERSION');
    sh(dir, 'merge', '--abort');
    expect(sh(dir, 'status', '--porcelain')).toBe('');
  });

  it('--no-demo with --ext writes only the given extensions', () => {
    mkdirSync(join(tmp, 'my-ext'));
    make({ dir: 'bare', demo: false, exts: ['./my-ext', `https://github.com/o/r#${SHA}:ext`] });
    const manifest = JSON.parse(readFileSync(join(tmp, 'bare', 'lit-crm.extensions.json'), 'utf8'));
    expect(manifest).toEqual({
      extensions: [
        { source: '../my-ext' },
        { source: 'https://github.com/o/r', ref: SHA, path: 'ext' },
      ],
    });
    expect(sh(join(tmp, 'bare'), 'status', '--porcelain')).toBe('');
  });

  it('--ref takes a branch, a tag or a full sha', () => {
    expect(make({ dir: 'at-main', ref: 'main' }).sha).toBe(commits.main);
    expect(make({ dir: 'at-tag', ref: 'v0.1.0' }).sha).toBe(commits['v0.1.0']);
    const r = make({ dir: 'at-sha', ref: commits['v0.1.0'] });
    expect(r.sha).toBe(commits['v0.1.0']);
    expect(readFileSync(join(tmp, 'at-sha', 'VERSION'), 'utf8')).toBe('0.1.0\n');
  });

  it('falls back to main when the source has no version tag', () => {
    const plain = join(tmp, 'plain');
    sh(tmp, 'clone', '-q', '--no-tags', source, plain);
    const r = scaffold(
      { dir: 'from-plain', demo: true, exts: [] },
      { source: plain, cwd: tmp, run },
    );
    expect(r).toMatchObject({ ref: 'main', sha: commits.main });
  });

  it('refuses a non-empty target directory and leaves it alone', () => {
    mkdirSync(join(tmp, 'taken'));
    writeFileSync(join(tmp, 'taken', 'keep.txt'), 'x');
    expect(() => make({ dir: 'taken' })).toThrow(/not empty/);
    expect(existsSync(join(tmp, 'taken', '.git'))).toBe(false);
  });
});
