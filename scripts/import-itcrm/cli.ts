/**
 * `bun run import:itcrm <sqlite file | mysqldump> --db <postgres url> [--admin <login>]
 *   [--files <dir>] [--dry-run] [--i-mean-it]`
 *
 * LIT-35. `--dry-run` plans only. A real run (which needs `--admin`) imports users, types,
 * projects, records (templates included) and saved filters, one transaction per table, then
 * their history (one more transaction). With `--files <dir>` the files follow (primary images of
 * Data rows from `rindubildes/<DataID>.jpg`, project files from `<order code>/...`), through the
 * app's storage (`FILE_STORAGE`). A dry run with `--files` only prints the files plan. A real
 * run ends with the verification report (counts by status, sums per type); exit 1 on mismatch.
 */
import { existsSync } from 'node:fs';
import {
  ImportFailedError,
  ImportRefusedError,
  importEntities,
  type TableResult,
} from './importEntities';
import { placeholderIds, planHistory } from './history';
import { createFileStorage } from '../../src/lib/files/storage/config.server';
import { planFiles, scanFiles, type FilesPlan } from './files';
import { importFiles, type FilesResult } from './importFiles';
import { importHistory, type HistoryResult } from './importHistory';
import { planImport } from './plan';
import { openSource, SourceError, type ItcrmReader } from './reader';
import { formatHistory, formatPlan } from './report';
import { loadSource, type ItcrmSource } from './source';
import { formatVerify, verifyImport } from './verify';
import type { ImportPlan } from './plan';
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

export function formatFilesPlan(p: FilesPlan, title = 'Files plan'): string {
  const s = p.stats;
  const lines = [
    `${title}: ${s.scanned} scanned, ${p.files.length} to import (${s.rowImages} row images, ${s.projectFiles} project files), ${p.skipped.length} skipped`,
    `  annotations: ${s.tagsRead} read, ${s.tagsPlanned} planned, ${s.tagsSkipped} skipped`,
  ];
  const reasons = new Map<string, number>();
  for (const k of p.skipped) reasons.set(k.reason, (reasons.get(k.reason) ?? 0) + 1);
  for (const [r, n] of reasons) lines.push(`  skipped ${n}: ${r}`);
  for (const k of p.skipped.slice(0, 20)) lines.push(`    ${k.rel}: ${k.reason}`);
  if (p.skipped.length > 20) lines.push(`    ... ${p.skipped.length - 20} more`);
  for (const a of p.anomalies.slice(0, 20)) lines.push(`  anomaly ${a.kind}: ${a.detail}`);
  if (p.anomalies.length > 20) lines.push(`  ... ${p.anomalies.length - 20} more anomalies`);
  return lines.join('\n');
}

export function formatFilesResult(r: FilesResult): string {
  return [
    `Files: created ${r.created} (${r.rowImages} row images, ${r.projectFiles} project files), annotations ${r.annotations}, already there ${r.alreadyThere}`,
    ...(r.noTarget.length
      ? [
          `  no target record or project (not created): ${r.noTarget.length}`,
          ...r.noTarget.slice(0, 20).map((n) => `    ${n}`),
        ]
      : []),
    ...formatFilesPlan(r.plan, 'Files plan').split('\n').slice(1),
  ].join('\n');
}

async function filesPlanFor(
  dir: string,
  source: ItcrmSource,
  plan: ImportPlan,
): Promise<FilesPlan> {
  const orders = new Map<number, string>();
  for (const o of source.orders)
    if (plan.imported.orders.has(o.id)) orders.set(o.id, o.code.trim());
  return planFiles({
    entries: await scanFiles(dir),
    orders,
    data: plan.imported.data,
    tags: source.photoTagger,
  });
}

export async function main(
  argv: string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> {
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
      if (parsed.files)
        console.log(formatFilesPlan(await filesPlanFor(parsed.files, source, plan)));
      return 0;
    }
    console.log(formatPlan(plan, from));
    const results = await importEntities(db, source, plan, { admin: parsed.admin as string });
    console.log(formatResults(results));
    const history = await importHistory(db, source, plan, { done: results });
    console.log(formatHistoryResult(history));
    let filesExpected: number | undefined;
    if (parsed.files) {
      const filesPlan = await filesPlanFor(parsed.files, source, plan);
      const files = await importFiles(db, createFileStorage(env), filesPlan, {
        done: results,
      });
      console.log(formatFilesResult(files));
      filesExpected = filesPlan.files.length - files.noTarget.length;
    }
    const report = await verifyImport(db, source, plan, filesExpected);
    console.log(formatVerify(report));
    return report.ok ? 0 : 1;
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
