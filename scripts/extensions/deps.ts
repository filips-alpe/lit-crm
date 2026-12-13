import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** npm packages an extension needs, from its `extension.json`. Versions are exact (`1.2.3`,
 *  `1.0.0-beta.2`): a range would let two installs of the same extension resolve differently. */
export type ExtensionDeps = {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

/** What `ext install` does with them against core's `package.json`. */
export type DepsPlan = {
  /** `name@version` to `bun add --exact` */
  add: string[];
  /** `name@version` to `bun add --exact --dev` */
  addDev: string[];
  /** already in core's package.json at the same exact version */
  kept: string[];
  /** core lists the package with a different spec: core's stays, the extension's is reported */
  conflicts: string[];
};

type PackageJson = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
// npm's rules, lowercase only; also keeps names from being read as `bun add` options.
const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const FIELDS = ['dependencies', 'devDependencies'] as const;

function readManifest(dir: string): Record<string, unknown> {
  const file = join(dir, 'extension.json');
  if (!existsSync(file)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`Invalid ${file}: ${(e as Error).message}`, { cause: e });
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function field(manifest: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = manifest[key];
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`extension.json "${key}" must be an object of package -> exact version`);
  }
  return value as Record<string, unknown>;
}

/** The extension's declared packages; throws on ranges, tags, urls or invalid names. */
export function readDependencies(dir: string): ExtensionDeps {
  const manifest = readManifest(dir);
  const out: ExtensionDeps = { dependencies: {}, devDependencies: {} };
  const inexact: string[] = [];
  for (const key of FIELDS) {
    for (const [name, version] of Object.entries(field(manifest, key))) {
      if (!NAME.test(name)) throw new Error(`Invalid package name "${name}" in extension.json`);
      if (typeof version !== 'string' || !EXACT.test(version)) {
        inexact.push(`${name}@${String(version)}`);
        continue;
      }
      out[key][name] = version;
    }
  }
  if (inexact.length) {
    throw new Error(
      `extension.json must pin exact versions (like 1.2.3), not: ${inexact.join(', ')}`,
    );
  }
  for (const name of Object.keys(out.dependencies)) {
    if (name in out.devDependencies) {
      throw new Error(`"${name}" is in both dependencies and devDependencies of extension.json`);
    }
  }
  return out;
}

/** Compare against core's package.json. A package core already lists is never changed. */
export function planDependencies(deps: ExtensionDeps, core: PackageJson): DepsPlan {
  const plan: DepsPlan = { add: [], addDev: [], kept: [], conflicts: [] };
  const pinned = { ...core.devDependencies, ...core.dependencies };
  for (const key of FIELDS) {
    for (const [name, version] of Object.entries(deps[key])) {
      const spec = pinned[name];
      if (spec === undefined) {
        (key === 'dependencies' ? plan.add : plan.addDev).push(`${name}@${version}`);
      } else if (spec === version) {
        plan.kept.push(`${name}@${version}`);
      } else {
        plan.conflicts.push(`${name}: extension wants ${version}, core pins ${spec} (core kept)`);
      }
    }
  }
  return plan;
}

/** Argv lists for `bun`, one per group that has packages. */
export function bunAddCommands(plan: DepsPlan): string[][] {
  const cmds: string[][] = [];
  if (plan.add.length) cmds.push(['add', '--exact', ...plan.add]);
  if (plan.addDev.length) cmds.push(['add', '--exact', '--dev', ...plan.addDev]);
  return cmds;
}

/** Package names an installed extension's manifest lists (for `ext uninstall`'s notice). */
export function listedPackages(dir: string): string[] {
  const manifest = readManifest(dir);
  return FIELDS.flatMap((key) => Object.keys(field(manifest, key)));
}
