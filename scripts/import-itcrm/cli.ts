/**
 * `bun run import:itcrm <sqlite file | mysqldump> --db <postgres url> [--admin <login>]
 *   [--files <dir>] [--dry-run] [--i-mean-it]`
 *
 * LIT-35. `--dry-run` plans only. A real run (which needs `--admin`) imports users, types,
 * projects, records (templates included) and saved filters, one transaction per table, then
 * their history (one more transaction); the file step (21) is not built yet.
 */
import { existsSync } from 'node:fs';
import {
  ImportFailedError,
  ImportRefusedError,
  importEntities,
  type TableResult,
} from './importEntities';
import { placeholderIds, planHistory } from './history';
import { importHistory, type HistoryResult } from './importHistory';
import { planImport } from './plan';
import { openSource, SourceError, type ItcrmReader } from './reader';
import { formatHistory, formatPlan } from './report';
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

export function formatResults(results: TableResult[]): string {
  return [
    'Imported:',
    ...results.map(
      (r) =>
        `  ${r.table.padEnd(8)} created ${r.created}, updated ${r.updated}, skipped ${r.skipped}`,
    ),
  ].join('\n');
}

export function formatHistoryResult(h: HistoryResult): string {
  const lines = [
    `History: created ${h.created}, already there ${h.alreadyThere}`,
    ...(['lit_record', 'lit_project_record', 'lit_project'] as const).map(
      (t) => `  ${t.padEnd(19)} created ${h.byTable[t]}`,
    ),
    ...formatHistory(h.plan, 'History plan').slice(1),
  ];
  return lines.join('\n');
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
  if (!parsed.dryRun && !parsed.admin) {
    console.error(`refused: a real import needs --admin <login>\n${USAGE}`);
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
    const from = { kind: reader.kind, path: parsed.source };
    if (parsed.dryRun) {
      console.log(formatPlan(plan, from, planHistory(source, placeholderIds(source, plan))));
      return 0;
    }
    console.log(formatPlan(plan, from));
    const results = await importEntities(db, source, plan, { admin: parsed.admin as string });
    console.log(formatResults(results));
    const history = await importHistory(db, source, plan, { done: results });
    console.log(formatHistoryResult(history));
    console.log('Files are not imported yet (LIT-35 step 21).');
    return 0;
  } catch (e) {
    if (e instanceof ImportFailedError) {
      console.error(e.message);
      if (e.done.length) console.error(`Already committed:\n${formatResults(e.done)}`);
      return 1;
    }
    if (e instanceof ImportRefusedError) {
      console.error(e.message);
      return 2;
    }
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
