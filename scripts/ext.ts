import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  gitCloneArgs,
  installExtension,
  listExtensions,
  resolveSubdir,
  uninstallExtension,
} from './extensions/lib';
import {
  bunAddCommands,
  listedPackages,
  planDependencies,
  readDependencies,
} from './extensions/deps';
import {
  MANIFEST_FILE,
  isGitSource,
  parseManifest,
  syncManifest,
  writeSyncIgnore,
} from './extensions/manifest';

const ROOT = resolve(import.meta.dirname, '../src/extensions');
const APP = resolve(import.meta.dirname, '..');
const MESSAGES = resolve(import.meta.dirname, '../messages');
const ROUTES = resolve(import.meta.dirname, '../src/routes/(app)/x');
const USAGE = `Usage: bun run ext <command>

  install <path|git-url> [--path <subdir>] [--force]
                                     copy an extension into src/extensions/<id>, its routes/
                                     folder into src/routes/(app)/x/<id> (served at /x/<id>/...),
                                     and merge its messages/<locale>.json keys into messages/
                                     (--path: the extension lives in <subdir> of the source);
                                     extension.json dependencies/devDependencies (exact versions)
                                     are added with bun add --exact, never over core's own
  uninstall <id>                     remove src/extensions/<id>, its routes and message keys
                                     (npm packages it added stay; the command lists them)
  list                               show installed extensions
  sync                               install every extension lit-crm.extensions.json lists
                                     (local paths, or git URLs pinned to a full commit sha;
                                     replaces earlier installs; the installed folders are
                                     gitignored as build output)

Extensions are code that runs in the app: only install ones you trust.`;

/** Recompile the paraglide messages (same project/outdir as the vite plugin) so type checks
 *  and the dev server see the changed message keys straight away. */
function compileMessages(): void {
  execFileSync(
    join(APP, 'node_modules/.bin/paraglide-js'),
    ['compile', '--project', './project.inlang', '--outdir', './src/lib/paraglide', '--silent'],
    { cwd: APP, stdio: 'inherit' },
  );
}

/** Install the extension folder `source`: dependencies, files, routes, messages. */
function installFrom(source: string, force: boolean): string {
  // Validate before copying anything: a range refuses the whole install.
  const core = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'));
  const plan = planDependencies(readDependencies(source), core);
  const { id, replaced } = installExtension(source, ROOT, {
    force,
    messagesDir: MESSAGES,
    routesDir: ROUTES,
  });
  for (const conflict of plan.conflicts) console.warn(`Dependency conflict: ${conflict}`);
  for (const args of bunAddCommands(plan)) {
    console.log(`bun ${args.join(' ')}`);
    execFileSync('bun', args, { cwd: APP, stdio: 'inherit' });
  }
  compileMessages();
  console.log(`${replaced ? 'Replaced' : 'Installed'} "${id}" in src/extensions/${id}`);
  return id;
}

function install(source: string, force: boolean, sub?: string): void {
  let dir = resolve(source);
  let tmp: string | null = null;
  if (isGitSource(source)) {
    tmp = mkdtempSync(join(tmpdir(), 'ext-clone-'));
    execFileSync('git', gitCloneArgs(source, tmp), { stdio: 'inherit' });
    dir = tmp;
  }
  try {
    installFrom(resolveSubdir(dir, sub), force);
    console.log('Set `rendererId` on any types that should use its renderers, then restart dev.');
  } finally {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
  }
}

async function sync(): Promise<void> {
  const file = join(APP, MANIFEST_FILE);
  if (!existsSync(file)) {
    console.log(`No ${MANIFEST_FILE}: nothing to sync.`);
    return;
  }
  const entries = parseManifest(readFileSync(file, 'utf8'), MANIFEST_FILE);
  const { installed, inPlace } = await syncManifest(entries, {
    appDir: APP,
    root: ROOT,
    install: (dir) => installFrom(dir, true),
  });
  writeSyncIgnore(ROOT, installed);
  writeSyncIgnore(ROUTES, installed);
  for (const id of inPlace) console.log(`"${id}" is already in src/extensions/${id}: left as is.`);
  console.log(`Synced ${installed.length + inPlace.length} extension(s) from ${MANIFEST_FILE}.`);
}

try {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const pathIdx = rest.indexOf('--path');
  if (pathIdx >= 0 && !rest[pathIdx + 1]) throw new Error('--path needs a subdirectory');
  if (cmd === 'install' && arg) {
    install(arg, rest.includes('--force'), pathIdx >= 0 ? rest[pathIdx + 1] : undefined);
  } else if (cmd === 'uninstall' && arg) {
    const packages = /^[a-z][a-z0-9-]*$/.test(arg) ? listedPackages(join(ROOT, arg)) : [];
    uninstallExtension(arg, ROOT, { messagesDir: MESSAGES, routesDir: ROUTES });
    compileMessages();
    console.log(`Removed "${arg}". Types that named its renderers fall back to the default view.`);
    if (packages.length) {
      console.log(
        `Left the npm packages its extension.json lists installed (others may use them): ${packages.join(', ')}. ` +
          'Remove unused ones with `bun remove <name>`.',
      );
    }
  } else if (cmd === 'sync' && !arg) {
    await sync();
  } else if (cmd === 'list') {
    const found = listExtensions(ROOT, { routesDir: ROUTES });
    if (!found.length) console.log('No extensions installed.');
    for (const { id, ...parts } of found) {
      const names = Object.entries(parts).flatMap(([k, v]) => (v ? [k] : []));
      console.log(`${id.padEnd(20)} ${names.join(', ')}`);
    }
  } else {
    console.log(USAGE);
    process.exitCode = cmd ? 1 : 0;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
