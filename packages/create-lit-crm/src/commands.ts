import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { MANIFEST_FILE, type Run, UsageError, latestVersionTag } from './scaffold.ts';

type Env = { cwd: string; run: Run; log?: (line: string) => void };

/** Thrown when `upgrade` stops on merge conflicts; the message tells the user what to do next. */
export class UpgradeConflict extends Error {
  constructor(
    readonly files: string[],
    readonly ref: string,
  ) {
    super(
      `Merging lit-crm ${ref} stopped on conflicts in:\n${files.map((f) => `  ${f}`).join('\n')}\n\n` +
        `Projects should not edit core files, so for core files take upstream's side:\n` +
        `  git checkout --theirs -- <file>\n` +
        `Resolve the rest by hand, then:\n` +
        `  git add -A && git commit --no-edit\n` +
        `  bun install && bun run ext sync && bun run check\n` +
        `Or give up on this upgrade with: git merge --abort`,
    );
  }
}

export type Command = { name: 'link'; dryRun: boolean } | { name: 'upgrade'; ref?: string };

/** Parse `link [--dry-run]` or `upgrade [--ref <ref>]`; null when argv is not a subcommand. */
export function parseCommand(argv: string[]): Command | null {
  const [name, ...rest] = argv;
  if (name === 'link') {
    for (const a of rest)
      if (a !== '--dry-run') throw new UsageError(`link: unknown argument ${a}`);
    return { name, dryRun: rest.includes('--dry-run') };
  }
  if (name === 'upgrade') {
    const cmd: Command = { name };
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] !== '--ref') throw new UsageError(`upgrade: unknown argument ${rest[i]}`);
      const v = rest[++i];
      if (v === undefined || v.startsWith('-')) throw new UsageError('--ref needs a value');
      cmd.ref = v;
    }
    return cmd;
  }
  return null;
}

function requireProject(cwd: string, command: string) {
  if (!existsSync(resolve(cwd, MANIFEST_FILE)) || !existsSync(resolve(cwd, '.git'))) {
    throw new UsageError(
      `${command}: run this inside a lit-crm project (a git repo with ${MANIFEST_FILE})`,
    );
  }
}

/** Exit status of a command as a boolean, for git's yes/no queries. */
function succeeds(run: Run, cmd: string, args: string[], cwd: string): boolean {
  try {
    run(cmd, args, { cwd, capture: true });
    return true;
  } catch {
    return false;
  }
}

export const NEON_DASHBOARD_STEP =
  'Add Neon by hand: Vercel dashboard -> your project -> Storage -> Create Database -> Neon, ' +
  'connected to all environments (it sets DATABASE_URL and DATABASE_URL_UNPOOLED).';

export const LINK_NEXT_STEPS = `Next:
  vercel env add AUTH_SECRET production          (a long random string)
  vercel env add LIT_ACCESS_PASSWORD production  (optional: one shared password for the site)
  git push                                       (Vercel deploys every push)
Then create the first admin as the README's "First run" section says.`;

/** Connect a project to GitHub, Vercel and Neon. Each step is printed before it runs; with
 *  `dryRun` nothing runs. Steps already done (an `origin` remote, a `.vercel/project.json`) are
 *  skipped, so a run that failed halfway can simply be repeated. */
export function link(opts: { dryRun: boolean }, env: Env): { ran: string[]; skipped: string[] } {
  const { cwd, run } = env;
  const log = env.log ?? (() => {});
  requireProject(cwd, 'link');
  const ran: string[] = [];
  const skipped: string[] = [];
  const step = (cmd: string, args: string[], skip?: string): void => {
    const line = [cmd, ...args].join(' ');
    if (skip) {
      log(`skip: ${line} (${skip})`);
      skipped.push(line);
      return;
    }
    log(line);
    if (opts.dryRun) return;
    run(cmd, args, { cwd });
    ran.push(line);
  };

  step(
    'gh',
    ['repo', 'create', basename(cwd), '--private', '--source', '.', '--push'],
    succeeds(run, 'git', ['remote', 'get-url', 'origin'], cwd)
      ? 'origin is already set'
      : undefined,
  );
  step(
    'vercel',
    ['link'],
    existsSync(resolve(cwd, '.vercel', 'project.json')) ? 'already linked' : undefined,
  );
  step('vercel', ['git', 'connect']);
  try {
    step('vercel', ['integration', 'add', 'neon']);
  } catch (e) {
    // Older vercel CLIs have no `integration add`; the dashboard does the same.
    log(`vercel integration add neon failed: ${(e as Error).message}`);
    log(NEON_DASHBOARD_STEP);
  }
  log(LINK_NEXT_STEPS);
  return { ran, skipped };
}

/** Merge a newer lit-crm into the project: fetch `ref` (default: the latest version tag on
 *  upstream, else main) from `upstream`, merge it, then `bun install`, `ext sync` and `check`.
 *  Refuses a dirty tree; stops with `UpgradeConflict` when the merge conflicts. */
export function upgrade(
  opts: { ref?: string },
  env: Env,
): { ref: string; sha: string; merged: boolean } {
  const { cwd, run } = env;
  const log = env.log ?? (() => {});
  requireProject(cwd, 'upgrade');
  const git = (...args: string[]) => run('git', args, { cwd, capture: true }).trim();

  if (!succeeds(run, 'git', ['remote', 'get-url', 'upstream'], cwd)) {
    throw new UsageError(
      'upgrade: no `upstream` remote; add it with `git remote add upstream <lit-crm url>`',
    );
  }
  if (git('status', '--porcelain')) {
    throw new UsageError('upgrade: the working tree has changes; commit or stash them first');
  }

  const ref =
    opts.ref ?? latestVersionTag(git('ls-remote', '--tags', '--refs', 'upstream')) ?? 'main';
  log(`Fetching lit-crm ${ref} from upstream`);
  git('fetch', '-q', '--no-tags', 'upstream', ref);
  const sha = git('rev-parse', 'FETCH_HEAD^{commit}');

  if (succeeds(run, 'git', ['merge-base', '--is-ancestor', sha, 'HEAD'], cwd)) {
    log(`Already up to date with lit-crm ${ref} (${sha.slice(0, 7)})`);
    return { ref, sha, merged: false };
  }

  log(`Merging lit-crm ${ref} (${sha.slice(0, 7)})`);
  try {
    git('merge', '-q', '--no-edit', '-m', `Upgrade lit-crm to ${ref} (${sha.slice(0, 7)})`, sha);
  } catch (e) {
    const conflicts = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
    if (conflicts.length) throw new UpgradeConflict(conflicts, ref);
    throw e;
  }

  for (const args of [['install'], ['run', 'ext', 'sync'], ['run', 'check']]) {
    log(['bun', ...args].join(' '));
    run('bun', args, { cwd });
  }
  return { ref, sha, merged: true };
}
