import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { NEON_DASHBOARD_STEP, UpgradeConflict, link, parseCommand, upgrade } from './commands.ts';
import { type Run, UsageError } from './scaffold.ts';

const SHA = 'a'.repeat(40);
const OLD = 'b'.repeat(40);

/** A runner that records every call and answers from `script` (keyed by "cmd arg arg...").
 *  A script value that is an Error is thrown, like a non-zero exit. Unscripted calls return ''. */
function mockRunner(script: Record<string, string | Error> = {}) {
  const calls: string[] = [];
  const run: Run = (cmd, args, { cwd }) => {
    const key = [cmd, ...args].join(' ');
    calls.push(key);
    expect(cwd).toBe(project);
    const out = script[key];
    if (out instanceof Error) throw out;
    return out ?? '';
  };
  return { run, calls };
}
const fail = () => new Error('exited with 1');

let project: string;
beforeEach(() => {
  project = join(mkdtempSync(join(tmpdir(), 'lit-crm-cmd-')), 'my-crm');
  mkdirSync(join(project, '.git'), { recursive: true });
  writeFileSync(join(project, 'lit-crm.extensions.json'), '{"extensions":[]}\n');
});
afterEach(() => rmSync(join(project, '..'), { recursive: true, force: true }));

describe('parseCommand', () => {
  it('reads link and upgrade, and leaves anything else to the scaffold parser', () => {
    expect(parseCommand(['link'])).toEqual({ name: 'link', dryRun: false });
    expect(parseCommand(['link', '--dry-run'])).toEqual({ name: 'link', dryRun: true });
    expect(parseCommand(['upgrade'])).toEqual({ name: 'upgrade' });
    expect(parseCommand(['upgrade', '--ref', 'v1.2.0'])).toEqual({
      name: 'upgrade',
      ref: 'v1.2.0',
    });
    expect(parseCommand(['my-crm', '--no-demo'])).toBeNull();
    expect(parseCommand([])).toBeNull();
  });

  it('refuses unknown arguments and a missing --ref value', () => {
    expect(() => parseCommand(['link', '--yes'])).toThrow(UsageError);
    expect(() => parseCommand(['upgrade', 'v1'])).toThrow(/unknown argument v1/);
    expect(() => parseCommand(['upgrade', '--ref'])).toThrow(/--ref needs a value/);
  });
});

const LINK_STEPS = [
  `gh repo create my-crm --private --source . --push`,
  'vercel link',
  'vercel git connect',
  'vercel integration add neon',
];

describe('link', () => {
  it('--dry-run prints every step and runs nothing but the origin probe', () => {
    const { run, calls } = mockRunner({ 'git remote get-url origin': fail() });
    const lines: string[] = [];
    const r = link({ dryRun: true }, { cwd: project, run, log: (l) => lines.push(l) });
    expect(basename(project)).toBe('my-crm');
    expect(calls).toEqual(['git remote get-url origin']);
    expect(lines.slice(0, 4)).toEqual(LINK_STEPS);
    expect(r).toEqual({ ran: [], skipped: [] });
  });

  it('runs gh, vercel link, git connect and the Neon integration in order', () => {
    const { run, calls } = mockRunner({ 'git remote get-url origin': fail() });
    const r = link({ dryRun: false }, { cwd: project, run });
    expect(calls).toEqual(['git remote get-url origin', ...LINK_STEPS]);
    expect(r.ran).toEqual(LINK_STEPS);
  });

  it('skips the steps already done, so a half-finished run can be repeated', () => {
    mkdirSync(join(project, '.vercel'));
    writeFileSync(join(project, '.vercel', 'project.json'), '{}');
    const { run, calls } = mockRunner({ 'git remote get-url origin': 'git@github.com:me/my-crm' });
    const r = link({ dryRun: false }, { cwd: project, run });
    expect(r.skipped).toEqual(LINK_STEPS.slice(0, 2));
    expect(calls).toEqual(['git remote get-url origin', ...LINK_STEPS.slice(2)]);
  });

  it('prints the dashboard step when the vercel CLI cannot add Neon', () => {
    const { run } = mockRunner({
      'git remote get-url origin': fail(),
      'vercel integration add neon': fail(),
    });
    const lines: string[] = [];
    const r = link({ dryRun: false }, { cwd: project, run, log: (l) => lines.push(l) });
    expect(r.ran).toEqual(LINK_STEPS.slice(0, 3));
    expect(lines).toContain(NEON_DASHBOARD_STEP);
  });

  it('stops at the first failing step', () => {
    const { run, calls } = mockRunner({
      'git remote get-url origin': fail(),
      'vercel link': new Error('vercel link exited with 1'),
    });
    expect(() => link({ dryRun: false }, { cwd: project, run })).toThrow(/vercel link/);
    expect(calls.at(-1)).toBe('vercel link');
  });

  it('refuses to run outside a project', () => {
    rmSync(join(project, 'lit-crm.extensions.json'));
    const { run, calls } = mockRunner();
    expect(() => link({ dryRun: true }, { cwd: project, run })).toThrow(/inside a lit-crm project/);
    expect(calls).toEqual([]);
  });
});

const LS_REMOTE = `${OLD}\trefs/tags/v0.1.0\n${SHA}\trefs/tags/v0.2.0\n`;
const UPGRADE_SCRIPT = {
  'git remote get-url upstream': 'https://github.com/filips-alpe/lit-crm',
  'git ls-remote --tags --refs upstream': LS_REMOTE,
  'git rev-parse FETCH_HEAD^{commit}': `${SHA}\n`,
  [`git merge-base --is-ancestor ${SHA} HEAD`]: fail(),
};
const MERGE = `git merge -q --no-edit -m Upgrade lit-crm to v0.2.0 (aaaaaaa) ${SHA}`;

describe('upgrade', () => {
  it('fetches the latest version tag, merges it, then installs, syncs and checks', () => {
    const { run, calls } = mockRunner(UPGRADE_SCRIPT);
    expect(upgrade({}, { cwd: project, run })).toEqual({ ref: 'v0.2.0', sha: SHA, merged: true });
    expect(calls).toEqual([
      'git remote get-url upstream',
      'git status --porcelain',
      'git ls-remote --tags --refs upstream',
      'git fetch -q --no-tags upstream v0.2.0',
      'git rev-parse FETCH_HEAD^{commit}',
      `git merge-base --is-ancestor ${SHA} HEAD`,
      MERGE,
      'bun install',
      'bun run ext sync',
      'bun run check',
    ]);
  });

  it('--ref skips the tag lookup; no version tag falls back to main', () => {
    const a = mockRunner(UPGRADE_SCRIPT);
    expect(upgrade({ ref: 'abc123' }, { cwd: project, run: a.run }).ref).toBe('abc123');
    expect(a.calls).not.toContain('git ls-remote --tags --refs upstream');
    expect(a.calls).toContain('git fetch -q --no-tags upstream abc123');

    const b = mockRunner({ ...UPGRADE_SCRIPT, 'git ls-remote --tags --refs upstream': '' });
    expect(upgrade({}, { cwd: project, run: b.run }).ref).toBe('main');
  });

  it('does nothing when the project already contains the ref', () => {
    const { run, calls } = mockRunner({
      ...UPGRADE_SCRIPT,
      [`git merge-base --is-ancestor ${SHA} HEAD`]: '',
    });
    expect(upgrade({}, { cwd: project, run }).merged).toBe(false);
    expect(calls.some((c) => c.startsWith('git merge ') || c.startsWith('bun'))).toBe(false);
  });

  it('stops on conflicts, names the files and says how to finish or abort', () => {
    const { run, calls } = mockRunner({
      ...UPGRADE_SCRIPT,
      [MERGE]: fail(),
      'git diff --name-only --diff-filter=U': 'src/hooks.server.ts\nREADME.md\n',
    });
    let err: unknown;
    try {
      upgrade({}, { cwd: project, run });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(UpgradeConflict);
    expect((err as UpgradeConflict).files).toEqual(['src/hooks.server.ts', 'README.md']);
    const msg = (err as Error).message;
    for (const s of ['src/hooks.server.ts', 'git merge --abort', 'git commit', 'bun run check']) {
      expect(msg).toContain(s);
    }
    expect(calls.some((c) => c.startsWith('bun'))).toBe(false);
  });

  it('rethrows a merge failure that left no conflicts', () => {
    const { run } = mockRunner({ ...UPGRADE_SCRIPT, [MERGE]: new Error('merge: unrelated') });
    expect(() => upgrade({}, { cwd: project, run })).toThrow(/merge: unrelated/);
  });

  it('refuses a dirty tree, a missing upstream, or a non-project directory', () => {
    const dirty = mockRunner({ ...UPGRADE_SCRIPT, 'git status --porcelain': ' M src/app.html' });
    expect(() => upgrade({}, { cwd: project, run: dirty.run })).toThrow(/commit or stash/);
    expect(dirty.calls.some((c) => c.startsWith('git fetch'))).toBe(false);

    const noUpstream = mockRunner({ 'git remote get-url upstream': fail() });
    expect(() => upgrade({}, { cwd: project, run: noUpstream.run })).toThrow(/no `upstream`/);

    rmSync(join(project, '.git'), { recursive: true });
    expect(() => upgrade({}, { cwd: project, run: mockRunner().run })).toThrow(UsageError);
  });
});
