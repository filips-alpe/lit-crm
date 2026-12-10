/**
 * One reader interface over every itcrm source (LIT-35): an SQLite file (the current itcrm
 * runtime) or a MariaDB `mysqldump` text file. A live MariaDB connection is not supported:
 * it would need a new driver dependency, and a dump covers the same data.
 */
import { closeSync, openSync, readSync } from 'node:fs';
import { openDumpReader } from './dumpReader';
import { openSqliteReader } from './sqliteReader';

export type ItcrmValue = string | number | null;
export type ItcrmRow = Readonly<Record<string, ItcrmValue>>;

export interface ItcrmReader {
  readonly kind: 'sqlite' | 'mysqldump';
  /** Table names as the source spells them. */
  tables(): Promise<string[]>;
  /** All rows of a table, matched case-insensitively; [] when the table is absent. */
  rows(table: string): Promise<ItcrmRow[]>;
  close(): void;
}

export class SourceError extends Error {}

const SQLITE_MAGIC = 'SQLite format 3\u0000';

function startsWithSqliteMagic(path: string): boolean {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(SQLITE_MAGIC.length);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return n === buf.length && buf.toString('latin1') === SQLITE_MAGIC;
  } finally {
    closeSync(fd);
  }
}

/** Opens the source named on the command line: SQLite by its file header, otherwise a dump. */
export function openSource(source: string): ItcrmReader {
  if (/^(mysql|mariadb):\/\//i.test(source)) {
    throw new SourceError(
      'A live MariaDB connection is not supported: export it with mysqldump and pass the dump file.',
    );
  }
  return startsWithSqliteMagic(source) ? openSqliteReader(source) : openDumpReader(source);
}
