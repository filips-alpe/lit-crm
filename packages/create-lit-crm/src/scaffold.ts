import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

/** Where lit-crm comes from unless `LIT_CRM_SOURCE` says otherwise (a git URL or local path). */
export const DEFAULT_SOURCE = 'https://github.com/filips-alpe/lit-crm';
export const MANIFEST_FILE = 'lit-crm.extensions.json';

/** One entry of the project manifest (same shape `bun run ext sync` reads). */
export type ManifestEntry = { source: string; path?: string; ref?: string };

export type Options = {
  dir: string;
  ref?: string;
  demo: boolean;
  /** Raw `--ext` values: `<local path>` or `<git url>#<sha>[:<subdir>]`. */
  exts: string[];
};

/** Runs one external command. Returns stdout when `capture` is set, throws on a non-zero exit.
 *  Every external command goes through this, so tests (and L7's cloud commands) can swap it. */
export type Run = (cmd: string, args: string[], opts: { cwd: string; capture?: boolean }) => string;

export function makeRunner(quiet = false): Run {
  return (cmd, args, { cwd, capture }) => {
    const piped = capture || quiet;
    const r = spawnSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: piped ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    if (r.error) throw new Error(`${cmd} ${args.join(' ')}: ${r.error.message}`);
    if (r.status !== 0) {
      const detail = piped ? `\n${(r.stderr || r.stdout || '').trim()}` : '';
      throw new Error(`${cmd} ${args.join(' ')} exited with ${r.status}${detail}`);
    }
    return piped ? (r.stdout ?? '') : '';
  };
}

export const USAGE = `Usage: create-lit-crm <dir> [--ref <tag|sha|branch>] [--no-demo] [--ext <source>]...
       create-lit-crm link [--dry-run]     (inside a project)
       create-lit-crm upgrade [--ref <ref>] (inside a project)

  --ref <ref>      lit-crm version to start from (default: the latest vX.Y.Z tag, else main)
  --no-demo        leave the franklin demo extension out of ${MANIFEST_FILE}
  --ext <source>   add an extension: a local path, or <git url>#<full sha>[:<subdir>]
                   (repeatable)

  link             gh repo create --private --source . --push, vercel link, vercel git connect,
                   vercel integration add neon; each printed before it runs, done steps skipped.
                   --dry-run prints only.
  upgrade          fetch <ref> (default: the latest vX.Y.Z tag on upstream, else main) from
                   upstream, merge it, bun install, ext sync, check; stops on conflicts.

Environment: LIT_CRM_SOURCE overrides where lit-crm is fetched from (default ${DEFAULT_SOURCE}).`;

export class UsageError extends Error {}

export function parseArgs(argv: string[]): Options {
  const opts: Options = { dir: '', demo: true, exts: [] };
  const value = (i: number, flag: string) => {
    const v = argv[i];
    if (v === undefined || v.startsWith('-')) throw new UsageError(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ref') opts.ref = value(++i, a);
    else if (a === '--ext') opts.exts.push(value(++i, a));
    else if (a === '--no-demo') opts.demo = false;
    else if (a.startsWith('-')) throw new UsageError(`Unknown option ${a}`);
    else if (opts.dir) throw new UsageError(`Unexpected argument ${a}`);
    else opts.dir = a;
  }
  if (!opts.dir) throw new UsageError('Missing <dir>');
  for (const e of opts.exts) parseExt(e, process.cwd(), process.cwd());
  return opts;
}

const FULL_SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const isGitSource = (s: string) =>
  /^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(s) || s.endsWith('.git') || /\.git#/.test(s);

/** Turn one `--ext` value into a manifest entry. Local paths are resolved against `cwd` and
 *  written relative to the project directory, which is where `ext sync` resolves them. */
export function parseExt(raw: string, cwd: string, projectDir: string): ManifestEntry {
  if (!isGitSource(raw)) {
    if (raw.includes('#')) throw new UsageError(`--ext ${raw}: "#<sha>" is only for git URLs`);
    const abs = isAbsolute(raw) ? raw : resolve(cwd, raw);
    return { source: relative(projectDir, abs) || '.' };
  }
  const hash = raw.lastIndexOf('#');
  if (hash < 0) throw new UsageError(`--ext ${raw}: a git source needs #<full commit sha>`);
  const source = raw.slice(0, hash);
  const [ref, ...rest] = raw.slice(hash + 1).split(':');
  if (!FULL_SHA.test(ref)) {
    throw new UsageError(`--ext ${raw}: "${ref}" is not a full commit sha`);
  }
  const path = rest.join(':');
  return { source, ref, ...(path && { path }) };
}

/** The highest plain vX.Y.Z (or X.Y.Z) tag in `git ls-remote --tags --refs` output, or null. */
export function latestVersionTag(lsRemote: string): string | null {
  const tags = lsRemote
    .split('\n')
    .map((l) => /\trefs\/tags\/(v?(\d+)\.(\d+)\.(\d+))$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => m !== null);
  tags.sort((a, b) => +b[2] - +a[2] || +b[3] - +a[3] || +b[4] - +a[4]);
  return tags[0]?.[1] ?? null;
}

type Log = (line: string) => void;

/** Create a lit-crm project in `opts.dir`. The project's history starts at the lit-crm commit
 *  it was made from (fetched shallow, so it is small), with one project commit on top: that keeps
 *  `upstream` a real ancestor, so later upgrades are ordinary merges. */
export function scaffold(
  opts: Options,
  env: { source: string; cwd: string; run: Run; log?: Log },
): { dir: string; ref: string; sha: string } {
  const { source, run, cwd } = env;
  const log = env.log ?? (() => {});
  const dir = resolve(cwd, opts.dir);
  if (existsSync(dir) && readdirSync(dir).length) {
    throw new UsageError(`${dir} already exists and is not empty`);
  }
  const exts = opts.exts.map((e) => parseExt(e, cwd, dir));

  const ref =
    opts.ref ??
    latestVersionTag(
      run('git', ['ls-remote', '--tags', '--refs', source], { cwd, capture: true }),
    ) ??
    'main';
  log(`Fetching lit-crm ${ref} from ${source}`);
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => run('git', args, { cwd: dir, capture: true }).trim();
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'upstream', source);
  git('fetch', '-q', '--depth', '1', '--no-tags', 'upstream', ref);
  const sha = git('rev-parse', 'FETCH_HEAD^{commit}');
  git('checkout', '-q', '-B', 'main', sha);

  const manifestPath = resolve(dir, MANIFEST_FILE);
  const base: ManifestEntry[] =
    opts.demo && existsSync(manifestPath)
      ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { extensions: ManifestEntry[] })
          .extensions
      : [];
  writeFileSync(manifestPath, JSON.stringify({ extensions: [...base, ...exts] }, null, 2) + '\n');
  log(`Wrote ${MANIFEST_FILE} (${base.length + exts.length} extension(s))`);

  const example = resolve(dir, '.env.example');
  if (existsSync(example) && !existsSync(resolve(dir, '.env'))) {
    copyFileSync(example, resolve(dir, '.env'));
    log('Wrote .env from .env.example (edit it before running the app)');
  }

  log('bun install');
  run('bun', ['install'], { cwd: dir });
  log('bun run ext sync');
  run('bun', ['run', 'ext', 'sync'], { cwd: dir });

  git('add', '-A');
  git(
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    `Create lit-crm project from ${ref} (${sha.slice(0, 7)})\n\nSource: ${source}`,
  );
  return { dir, ref, sha };
}
