import type { ExportCell } from './columns';

/**
 * LIT-27 CSV: UTF-8 with a byte-order mark (so Excel reads it as UTF-8), one delimiter
 * per locale: `;` for `lv` (where `,` is the decimal separator Excel expects), `,` for
 * everything else. Numbers stay plain (`12.5`, never `12,5`); RFC 4180 quoting; text
 * that would start a formula is neutralised (see {@link neutraliseFormula}).
 */

export const CSV_BOM = '﻿';
const EOL = '\r\n';

export type CsvDelimiter = ';' | ',';

/** The delimiter for an app locale. */
export function csvDelimiter(locale: string): CsvDelimiter {
  return locale === 'lv' ? ';' : ',';
}

/** A text cell a spreadsheet would run as a formula (`=`, `+`, `@`, a tab/CR, or `-`
 *  not followed by a digit) gets a leading `'`: record text never executes on open. */
export function neutraliseFormula(s: string): string {
  return /^[=+@\t\r]|^-(?![\d.])/.test(s) ? `'${s}` : s;
}

function csvField(cell: ExportCell, delimiter: CsvDelimiter): string {
  if (cell === null) return '';
  const s = typeof cell === 'number' ? String(cell) : neutraliseFormula(cell);
  return s.includes(delimiter) || /["\r\n]/.test(s) || /^\s|\s$/.test(s)
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

/** One CSV line (with its line ending). */
export function csvLine(cells: readonly ExportCell[], delimiter: CsvDelimiter): string {
  return cells.map((c) => csvField(c, delimiter)).join(delimiter) + EOL;
}

/** The whole file as text chunks: BOM + header, then one chunk per row. Consumes `rows`
 *  lazily, so a stream built from it never holds the export in memory. */
export async function* csvChunks(
  header: readonly string[],
  rows: AsyncIterable<readonly ExportCell[]>,
  delimiter: CsvDelimiter,
): AsyncGenerator<string> {
  yield CSV_BOM + csvLine(header, delimiter);
  for await (const row of rows) yield csvLine(row, delimiter);
}
