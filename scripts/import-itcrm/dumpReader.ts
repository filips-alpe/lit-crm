/**
 * A `mysqldump` text reader: enough of the MySQL/MariaDB dump dialect to read itcrm's tables.
 * Reads `CREATE TABLE` column lists (dumps omit them from `INSERT` by default) and
 * `INSERT [IGNORE] INTO` / `REPLACE INTO` rows (multi-row VALUES, MySQL string escapes, NULL,
 * numbers). Comments, conditional comments (`/*!40101 ... *\/`) and every other statement are
 * skipped. Any other literal (functions, hex, `_binary`) is refused with its position, never
 * guessed at.
 */
import { readFileSync } from 'node:fs';
import { SourceError, type ItcrmReader, type ItcrmRow, type ItcrmValue } from './reader';

/** Splits dump text into statements, dropping comments and keeping string literals intact. */
export function splitStatements(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "'" || c === '"' || c === '`') {
      const start = i;
      i++;
      while (i < n && text[i] !== c) {
        if (text[i] === '\\' && c !== '`') i++;
        i++;
      }
      i++;
      cur += text.slice(start, i);
    } else if (c === '-' && next === '-' && /\s/.test(text[i + 2] ?? ' ')) {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '#') {
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
    } else if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const ESCAPES: Record<string, string> = {
  '0': '\u0000',
  b: '\b',
  n: '\n',
  r: '\r',
  t: '\t',
  Z: '\u001a',
  '%': '\\%',
  _: '\\_',
};

class Cursor {
  i = 0;
  constructor(
    readonly s: string,
    readonly where: string,
  ) {}
  ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }
  peek(): string {
    this.ws();
    return this.s[this.i] ?? '';
  }
  expect(ch: string): void {
    if (this.peek() !== ch) this.fail(`expected "${ch}"`);
    this.i++;
  }
  fail(msg: string): never {
    const near = this.s.slice(this.i, this.i + 30).replace(/\s+/g, ' ');
    throw new SourceError(`mysqldump ${this.where}: ${msg} near "${near}"`);
  }
  ident(): string {
    this.ws();
    if (this.s[this.i] === '`') {
      const end = this.s.indexOf('`', this.i + 1);
      if (end === -1) this.fail('unterminated identifier');
      const name = this.s.slice(this.i + 1, end);
      this.i = end + 1;
      return name;
    }
    const m = /^[A-Za-z0-9_$]+/.exec(this.s.slice(this.i));
    if (!m) this.fail('expected an identifier');
    this.i += m[0].length;
    return m[0];
  }
  string(): string {
    const q = this.s[this.i];
    this.i++;
    let out = '';
    for (;;) {
      if (this.i >= this.s.length) this.fail('unterminated string');
      const c = this.s[this.i];
      if (c === '\\') {
        const e = this.s[this.i + 1] ?? '';
        out += ESCAPES[e] ?? e;
        this.i += 2;
      } else if (c === q) {
        if (this.s[this.i + 1] === q) {
          out += q;
          this.i += 2;
        } else {
          this.i++;
          return out;
        }
      } else {
        out += c;
        this.i++;
      }
    }
  }
  value(): ItcrmValue {
    const c = this.peek();
    if (c === "'" || c === '"') return this.string();
    const rest = this.s.slice(this.i);
    const num = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?/.exec(rest);
    if (num) {
      this.i += num[0].length;
      return Number(num[0]);
    }
    if (/^NULL\b/i.test(rest)) {
      this.i += 4;
      return null;
    }
    this.fail('unsupported literal');
  }
}

/** Column names of a `CREATE TABLE` body, in order (keys and constraints skipped). */
function createColumns(stmt: string): { table: string; columns: string[] } {
  const cur = new Cursor(stmt, 'CREATE TABLE');
  cur.i = /^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?/i.exec(stmt)?.[0].length ?? 0;
  const table = cur.ident();
  cur.expect('(');
  const columns: string[] = [];
  let depth = 1;
  let part = '';
  const flush = () => {
    const p = part.trim();
    if (p.startsWith('`')) columns.push(p.slice(1, p.indexOf('`', 1)));
    else if (
      /^[A-Za-z_]/.test(p) &&
      !/^(PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FULLTEXT|SPATIAL|CHECK|FOREIGN)\b/i.test(p)
    )
      columns.push(/^[A-Za-z0-9_$]+/.exec(p)?.[0] ?? '');
    part = '';
  };
  while (cur.i < stmt.length && depth > 0) {
    const c = stmt[cur.i];
    if (c === "'" || c === '"') {
      const start = cur.i;
      cur.string();
      part += stmt.slice(start, cur.i);
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth === 0) break;
    if (c === ',' && depth === 1) flush();
    else part += c;
    cur.i++;
  }
  flush();
  return { table, columns: columns.filter(Boolean) };
}

function insertRows(
  stmt: string,
  known: Map<string, string[]>,
): { table: string; rows: ItcrmRow[] } {
  const head =
    /^(INSERT(\s+(LOW_PRIORITY|DELAYED|HIGH_PRIORITY))?(\s+IGNORE)?|REPLACE)\s+(INTO\s+)?/i.exec(
      stmt,
    );
  const cur: Cursor = new Cursor(stmt, 'INSERT');
  cur.i = head?.[0].length ?? 0;
  const table = cur.ident();
  let columns: string[] | undefined;
  if (cur.peek() === '(') {
    cur.i++;
    columns = [];
    for (;;) {
      columns.push(cur.ident());
      if (cur.peek() === ',') cur.i++;
      else break;
    }
    cur.expect(')');
  } else {
    columns = known.get(table.toLowerCase());
    if (!columns) cur.fail(`no column list and no CREATE TABLE for "${table}"`);
  }
  cur.ws();
  if (!/^VALUES?\b/i.test(stmt.slice(cur.i))) cur.fail('expected VALUES');
  cur.i += /^VALUES?/i.exec(stmt.slice(cur.i))?.[0].length ?? 0;
  const rows: ItcrmRow[] = [];
  for (;;) {
    cur.expect('(');
    const vals: ItcrmValue[] = [];
    for (;;) {
      vals.push(cur.value());
      if (cur.peek() === ',') cur.i++;
      else break;
    }
    cur.expect(')');
    if (vals.length !== columns.length)
      cur.fail(`${vals.length} values for ${columns.length} columns`);
    const row: Record<string, ItcrmValue> = {};
    columns.forEach((col, k) => (row[col] = vals[k]));
    rows.push(row);
    if (cur.peek() === ',') cur.i++;
    else break;
  }
  return { table, rows };
}

/** Parses dump text into rows per table (keyed by the dump's table name). */
export function parseDump(text: string): Map<string, ItcrmRow[]> {
  const columns = new Map<string, string[]>();
  const tables = new Map<string, ItcrmRow[]>();
  for (const stmt of splitStatements(text)) {
    if (/^CREATE\s+TABLE\b/i.test(stmt)) {
      const { table, columns: cols } = createColumns(stmt);
      columns.set(table.toLowerCase(), cols);
      if (!tables.has(table)) tables.set(table, []);
    } else if (/^(INSERT|REPLACE)\b/i.test(stmt)) {
      const { table, rows } = insertRows(stmt, columns);
      const name = [...tables.keys()].find((k) => k.toLowerCase() === table.toLowerCase()) ?? table;
      const list = tables.get(name) ?? [];
      for (const row of rows) list.push(row);
      tables.set(name, list);
    }
  }
  return tables;
}

export function dumpReaderFromText(text: string): ItcrmReader {
  const tables = parseDump(text);
  return {
    kind: 'mysqldump',
    async tables() {
      return [...tables.keys()];
    },
    async rows(table) {
      const name = [...tables.keys()].find((k) => k.toLowerCase() === table.toLowerCase());
      return name ? (tables.get(name) ?? []) : [];
    },
    close() {},
  };
}

export function openDumpReader(path: string): ItcrmReader {
  return dumpReaderFromText(readFileSync(path, 'utf8'));
}
