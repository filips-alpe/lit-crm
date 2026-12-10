/**
 * SQLite reader. Uses `node:sqlite` (present in both Bun and Node) rather than `bun:sqlite`, so
 * the same code runs under the CLI (bun) and the vitest unit project (node). Opened read-only.
 */
import { DatabaseSync } from 'node:sqlite';
import type { ItcrmReader, ItcrmRow, ItcrmValue } from './reader';

function toValue(v: unknown): ItcrmValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return Buffer.from(v).toString('utf8');
  return String(v);
}

export function openSqliteReader(path: string): ItcrmReader {
  const db = new DatabaseSync(path, { readOnly: true });
  const names = (): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => String(r.name));

  return {
    kind: 'sqlite',
    async tables() {
      return names();
    },
    async rows(table) {
      const name = names().find((n) => n.toLowerCase() === table.toLowerCase());
      if (!name) return [];
      const quoted = `"${name.replaceAll('"', '""')}"`;
      return db
        .prepare(`SELECT * FROM ${quoted} ORDER BY rowid`)
        .all()
        .map((r) => {
          const row: Record<string, ItcrmValue> = {};
          for (const [k, v] of Object.entries(r)) row[k] = toValue(v);
          return row as ItcrmRow;
        });
    },
    close() {
      db.close();
    },
  };
}
