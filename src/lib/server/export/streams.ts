import { PassThrough, Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import type { ExportCell } from '$lib/records/export/columns';

/**
 * LIT-27 byte streams for an export. Both pull rows lazily from the record source, so
 * the export is never held in memory; a cancelled download stops reading pages.
 */

/** Text chunks as a pull-driven UTF-8 byte stream (backpressure: one chunk per pull). */
export function textStream(chunks: AsyncGenerator<string>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

/** One-sheet XLSX through exceljs' streaming `WorkbookWriter`: each row is committed
 *  (written to the zip and dropped) as soon as it is read. Numbers stay numbers; text is
 *  written as a string cell, never as a formula. */
export function xlsxStream(
  sheetName: string,
  header: readonly string[],
  rows: AsyncIterable<readonly ExportCell[]>,
): ReadableStream<Uint8Array> {
  const out = new PassThrough();
  const write = async () => {
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: out,
      useStyles: false,
      useSharedStrings: false,
    });
    const sheet = workbook.addWorksheet(sheetName);
    sheet.addRow([...header]).commit();
    for await (const row of rows) {
      if (out.destroyed) return;
      sheet.addRow([...row]).commit();
    }
    sheet.commit();
    await workbook.commit();
  };
  write().catch((err: unknown) => out.destroy(err instanceof Error ? err : new Error(String(err))));
  return Readable.toWeb(out) as ReadableStream<Uint8Array>;
}
