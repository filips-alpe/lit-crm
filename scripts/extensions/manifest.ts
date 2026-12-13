import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { resolveSubdir } from './lib';

/** The project manifest at the app root: which extensions `bun run ext sync` installs. */
export const MANIFEST_FILE = 'lit-crm.extensions.json';

/** One extension: a local path (relative to the app root) or a git URL pinned to a full commit
 *  sha, with the extension optionally in a subdirectory `path` of the source. */
export type ManifestEntry = { source: string; path?: string; ref?: string };

const FULL_SHA = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
const KEYS = new Set(['source', 'path', 'ref']);

export const isGitSource = (s: string) =>
  /^(https?:\/\/|git@|ssh:\/\/|file:\/\/)/.test(s) || s.endsWith('.git');

/** Parse and validate the manifest text. Every problem throws, naming `file`. */
export function parseManifest(text: string, file = MANIFEST_FILE): ManifestEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`Invalid ${file}: ${(e as Error).message}`, { cause: e });
  }
  const list = (parsed as { extensions?: unknown } | null)?.extensions;
  if (Array.isArray(parsed) || !Array.isArray(list)) {
    throw new Error(`Invalid ${file}: expected { "extensions": [...] } with an "extensions" array`);
  }
  return list.map((raw: unknown, i): ManifestEntry => {
    const at = `${file} extensions[${i}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${at}: expected an object with "source"`);
    }
    const entry = raw as Record<string, unknown>;
    const unknownKeys = Object.keys(entry).filter((k) => !KEYS.has(k));
    if (unknownKeys.length) throw new Error(`${at}: unknown key(s) ${unknownKeys.join(', ')}`);
    const { source, path, ref } = entry;
    if (typeof source !== 'string' || !source) throw new Error(`${at}: "source" must be a string`);
    if (source.startsWith('-')) throw new Error(`${at}: Invalid source "${source}"`);
    if (path !== undefined && typeof path !== 'string') {
      throw new Error(`${at}: "path" must be a string`);
    }
    if (ref !== undefined && typeof ref !== 'string')
      throw new Error(`${at}: "ref" must be a string`);
    if (isGitSource(source)) {
      if (!ref || !FULL_SHA.test(ref)) {
        throw new Error(`${at}: git source "${source}" needs "ref" set to a full commit sha`);
      }
    } else if (ref !== undefined) {
      throw new Error(`${at}: "ref" is only for git sources (local paths are used as they are)`);
    }
    return {
      source,
      ...(path !== undefined && { path }),
      ...(ref !== undefined && { ref }),
    };
  });
}

/** The codeload tarball URL for a github.com HTTPS repo at `sha`, or null for other hosts. */
export function codeloadUrl(source: string, sha: string): string | null {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(source);
  return m ? `https://codeload.github.com/${m[1]}/${m[2]}/tar.gz/${sha}` : null;
}

export type SourcePlan =
  | { kind: 'local'; dir: string }
  | { kind: 'tarball'; url: string }
  | { kind: 'git'; url: string; sha: string };

export function planSource(entry: ManifestEntry, appDir: string): SourcePlan {
  if (!isGitSource(entry.source)) return { kind: 'local', dir: resolve(appDir, entry.source) };
  const sha = entry.ref ?? '';
  const url = codeloadUrl(entry.source, sha);
  return url ? { kind: 'tarball', url } : { kind: 'git', url: entry.source, sha };
}

/** Fetch a git or tarball source into the empty folder `dest`. */
async function fetchSource(plan: Exclude<SourcePlan, { kind: 'local' }>, dest: string) {
  if (plan.kind === 'tarball') {
    const res = await fetch(plan.url);
    if (!res.ok) throw new Error(`Download failed (${res.status}): ${plan.url}`);
    const input = Buffer.from(await res.arrayBuffer());
    execFileSync('tar', ['xz', '-C', dest, '--strip-components', '1'], { input });
    return;
  }
  // Shallow fetch of exactly the pinned commit (never via git's `ext::` transport).
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dest, '-c', 'protocol.ext.allow=never', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
  git('init', '-q');
  git('fetch', '-q', '--depth', '1', '--', plan.url, plan.sha);
  git('-c', 'advice.detachedHead=false', 'checkout', '-q', 'FETCH_HEAD');
  const head = git('rev-parse', 'HEAD');
  if (head !== plan.sha) throw new Error(`Fetched ${head}, expected ${plan.sha} from ${plan.url}`);
}

/** Install every manifest entry with `install` (which copies a folder in and returns its id).
 *  A local source that already is `<root>/<id>` is left in place. Git and tarball sources are
 *  fetched to a temp folder that is removed afterwards. */
export async function syncManifest(
  entries: ManifestEntry[],
  opts: { appDir: string; root: string; install: (dir: string) => string },
): Promise<{ installed: string[]; inPlace: string[] }> {
  const installed: string[] = [];
  const inPlace: string[] = [];
  for (const entry of entries) {
    const plan = planSource(entry, opts.appDir);
    let tmp: string | null = null;
    try {
      let dir: string;
      if (plan.kind === 'local') {
        dir = plan.dir;
      } else {
        tmp = mkdtempSync(join(tmpdir(), 'ext-sync-'));
        await fetchSource(plan, tmp);
        dir = tmp;
      }
      const source = resolveSubdir(dir, entry.path);
      if (!existsSync(source)) throw new Error(`Source not found: ${entry.source}`);
      if (dirname(resolve(source)) === resolve(opts.root)) {
        inPlace.push(basename(source));
        continue;
      }
      installed.push(opts.install(source));
    } finally {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
    }
  }
  return { installed, inPlace };
}

/** Make git ignore the folders `ext sync` installed in `dir` (they are build output): writes
 *  `<dir>/.gitignore` listing them and itself, or removes it when nothing was synced. A missing
 *  `dir` is left alone. */
export function writeSyncIgnore(dir: string, ids: string[]): void {
  if (!existsSync(dir)) return;
  const file = join(dir, '.gitignore');
  if (!ids.length) {
    rmSync(file, { force: true });
    return;
  }
  const lines = [
    `# Written by \`bun run ext sync\`: extensions installed from ${MANIFEST_FILE} are build`,
    '# output. Do not edit; local extensions you commit are not listed here.',
    '/.gitignore',
    ...[...new Set(ids)].sort().map((id) => `/${id}/`),
  ];
  writeFileSync(file, lines.join('\n') + '\n');
}
