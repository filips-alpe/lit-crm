/** Plain-text dry-run report (LIT-35 AC #2). */
import type { HistoryPlan } from './history';
import type { ImportPlan } from './plan';

const pad = (v: string | number, w: number) => String(v).padStart(w);

/** The History section: what the history import writes (or, in a dry run, would write). */
export function formatHistory(history: HistoryPlan, heading = 'History'): string[] {
  const { rows, stats, anomalies } = history;
  const dropped = Object.entries(stats.droppedFields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, n]) => `${name} ${n}`)
    .join(', ');
  const out = [
    `${heading} (${stats.entries} Changes entries read):`,
    `  rows ${rows.length}: lit_record ${stats.rows.lit_record}, lit_project_record ${stats.rows.lit_project_record}, lit_project ${stats.rows.lit_project}`,
    `  paired with a data_auditing snapshot: ${stats.paired}`,
    `  data_auditing snapshots skipped (no time or actor): ${stats.unpairedSnapshots}`,
    `  fields with no lit-crm column, dropped: ${dropped || 'none'}`,
    `  rows with no actor (user not imported): ${stats.noActor}`,
    `  histories skipped (see anomalies): ${stats.skippedHistories}`,
    `  records with history that are not imported (templates, skipped): ${stats.notImported}`,
  ];
  out.push(`  history anomalies (${anomalies.length}):`);
  if (!anomalies.length) out.push('    none');
  for (const a of anomalies)
    out.push(`    [${a.kind}] ${a.table}${a.id === null ? '' : ` #${a.id}`}: ${a.detail}`);
  return out;
}

export function formatPlan(
  plan: ImportPlan,
  source: { kind: string; path: string },
  history?: HistoryPlan,
): string {
  const out: string[] = [];
  out.push(`itcrm import dry run (${source.kind}: ${source.path}); nothing was written.`, '');
  out.push(
    `${'table'.padEnd(14)}${pad('read', 7)}${pad('create', 8)}${pad('update', 8)}${pad('skipped', 9)}`,
  );
  for (const t of plan.tables) {
    out.push(
      `${t.table.padEnd(14)}${pad(t.read, 7)}${pad(t.create, 8)}${pad(t.update, 8)}${pad(t.skipped, 9)}${t.note ? `  (${t.note})` : ''}`,
    );
  }
  out.push('');
  if (plan.missingTables.length) out.push(`Missing tables: ${plan.missingTables.join(', ')}`);
  if (plan.skippedTables.length) {
    out.push('Skipped tables:');
    for (const s of plan.skippedTables) out.push(`  ${s.table}: ${s.rows} rows (${s.reason})`);
  }
  const dead = Object.entries(plan.deadColumns)
    .map(([col, n]) => `${col} ${n}`)
    .join(', ');
  out.push(`Skipped dead Data columns (rows with a value): ${dead}`);
  out.push('', 'Records that become owner-only (IDPerson -> ownerId), per person:');
  if (!plan.ownerOnly.length) out.push('  none');
  for (const o of plan.ownerOnly)
    out.push(`  #${o.personId} ${o.login ?? '(user not imported)'}: ${o.records}`);
  out.push('', `Anomalies (${plan.anomalies.length}):`);
  if (!plan.anomalies.length) out.push('  none');
  for (const a of plan.anomalies)
    out.push(`  [${a.kind}] ${a.table}${a.id === null ? '' : ` #${a.id}`}: ${a.detail}`);
  if (history) out.push('', ...formatHistory(history, 'History (planned)'));
  return out.join('\n');
}
