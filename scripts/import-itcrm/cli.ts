/**
 * `bun run import:itcrm <sqlite file | mysqldump> --db <postgres url> [--admin <login>]
 *   [--files <dir>] [--dry-run] [--i-mean-it]`
 *
 * LIT-35. This step ships the readers and the dry run; a real import refuses until the
 * entity, history and file steps land.
 */
import { existsSync } from 'node:fs';
import { planImport } from './plan';
import { openSource, SourceError, type ItcrmReader } from './reader';
import { formatPlan } from './report';
import { loadSource } from './source';
import { checkTarget, connectTarget, readTargetSnapshot } from './target';

export interface CliArgs {
  source: string | null;
  db: string | undefined;
  admin: string | null;
  files: string | null;
  dryRun: boolean;
  iMeanIt: boolean;
  help: boolean;
}

export const USAGE =
  'usage: bun run import:itcrm <sqlite file | mysqldump file> --db <postgres url> ' +
  '[--admin <login>] [--files <dir>] [--dry-run] [--i-mean-it]';

export function parseArgs(argv: string[]): CliArgs | { error: string } {
  const args: CliArgs = {
    source: null,
    db: undefined,
    admin: null,
    files: null,
    dryRun: false,
    iMeanIt: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      return v;
    };
    try {
      if (a === '--db') args.db = value();
      else if (a === '--admin') args.admin = value();
      else if (a === '--files') args.files = value();
      else if (a === '--dry-run') args.dryRun = true;
      else if (a === '--i-mean-it') args.iMeanIt = true;
      else if (a === '--help' || a === '-h') args.help = true;
      else if (a.startsWith('--')) return { error: `unknown option ${a}` };
      else if (args.source === null) args.source = a;
      else return { error: `unexpected argument ${a}` };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
  return args;
}

export async function main(argv: string[], env: { DATABASE_URL?: string }): Promise<number> {
  const parsed = parseArgs(argv);
  if ('error' in parsed) {
    console.error(`${parsed.error}\n${USAGE}`);
    return 2;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (!parsed.source) {
    console.error(`a source is required\n${USAGE}`);
    return 2;
  }
  const target = checkTarget(parsed.db, env, parsed.iMeanIt);
  if (!target.ok) {
    console.error(`refused: ${target.reason}`);
    return 2;
  }
  if (!/^(mysql|mariadb):\/\//i.test(parsed.source) && !existsSync(parsed.source)) {
    console.error(`source not found: ${parsed.source}`);
    return 2;
  }
  if (parsed.files && !existsSync(parsed.files)) {
    console.error(`--files directory not found: ${parsed.files}`);
    return 2;
  }
  if (!parsed.dryRun) {
    console.error(
      'A real import is not available yet (LIT-35 entity, history and file steps); use --dry-run.',
    );
    return 2;
  }

  let reader: ItcrmReader;
  try {
    reader = openSource(parsed.source);
  } catch (e) {
    if (e instanceof SourceError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  }
  const db = connectTarget(parsed.db as string);
  try {
    const source = await loadSource(reader);
    const snapshot = await readTargetSnapshot(db);
    const plan = planImport(source, snapshot, { admin: parsed.admin });
    console.log(formatPlan(plan, { kind: reader.kind, path: parsed.source }));
    return 0;
  } catch (e) {
    if (e instanceof SourceError) {
      console.error(e.message);
      return 2;
    }
    throw e;
  } finally {
    reader.close();
    await db.$disconnect();
  }
}
