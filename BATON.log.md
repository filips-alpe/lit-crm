# BATON log (agent-owned: append/Edit only)

Status: running

## Done

- Session 1: LIT-27 step 1 done. `src/lib/server/repos/records.ts` gains `countRecords`, `listRecordTypeIds`, `streamRecords` (list WHERE + order, keyset pages of 500, amounts via `withAccess`). Pure `src/lib/records/export/columns.ts` (single type -> layout labels in order; mixed -> fields common to every type, then type/creator/assignee/projects/createdAt; ISO dates, plain numbers, lists joined `|`, masked amount -> empty; amount headers get a caller-supplied note when any amount is masked) and `csv.ts` (BOM, `;` for lv / `,` otherwise, RFC 4180 quoting, formula-injection neutralised with a leading `'`). `src/lib/server/export/recordExport.ts`: `prepareRecordExport(options, headers, {cap, batchSize})` counts first and throws `ExportTooLargeError` above `EXPORT_ROW_CAP` (20 000), resolves types/columns, masked count via `listRecordTotals`, and a lazy `rows()` that re-enters the acting user's `runAs` context per page (so a streamed body consumed after the handler stays scoped; step 2 must still call it inside the request). Verified: check 0 errors; eslint clean; prettier warns only on `BATON.md` (pre-existing in HEAD) and the lix README; unit 456/456; server `recordExport.rls.test.ts` (7: hidden/owned-by-others absent, owner sees own, masked empty + header note, mixed columns = list rows, keyset order for both sorts x both dirs at batch 2, consumption outside context still scoped, cap) + `records.list.rls.test.ts` pass on 5441. Note: a `lit-baton-pg` container was already up on 5441 (not started by this run); tests used it and it was left running. Not done: endpoint/XLSX/UI (step 2).

## Next step

2. LIT-27 endpoint + UI: `/data/export` for CSV and XLSX (`exceljs` streaming), cap check before streaming, Export menu on `/data` keeping the current URL params, en/lv; README section; route tests (see Order #2 in BATON.md). Reuse `prepareRecordExport` + `csvChunks`/`csvDelimiter`; pass i18n headers and the masked note.
