---
id: LIT-27
title: Export the filtered record list to CSV and XLSX
status: Done
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - export
milestone: m-2
dependencies:
  - LIT-19
references:
  - ~/projects/itcrm/classes/Data.class.php (Export)
  - ~/projects/itcrm/templates/Data/Excel.tpl
  - >-
    backlog/tasks/lit-17 -
    Tool-launchers-spin-up-Dolibarr-Odoo-Twenty-Evidence-with-a-data-subset-or-a-users-full-visible-data.md
priority: medium
type: feature
ordinal: 23000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm exports the whole filtered list (not just the visible page) as a SpreadsheetML .xml file that Excel opens, with negative sums shown positive. lit-crm has no export.

Add an export of the current /data query. Rows come through the scoped `prisma` client so only what the user may read is exported; masked amounts are exported empty, never as 0; hidden records never appear. LIT-17 plans a tool-neutral export step reading records through the permission model: if it lands first, reuse it, otherwise write this one so LIT-17 can reuse it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An Export action on /data downloads CSV (UTF-8 with BOM, ; or , per locale setting documented) and XLSX of every record matching the current filters, ordered as the list
- [x] #2 Columns follow the type layouts: when one type is filtered, its layout labels in layout order; for a mixed list, the common columns plus type code, creator, assignee, projects, createdAt
- [x] #3 Dates and numbers are exported as machine values (ISO date, plain numbers), not locale strings; list fields joined with a documented separator
- [x] #4 Masked amounts export as empty and the file says so in a header note or sidecar; a restricted user's export equals what the list shows
- [x] #5 Large exports stream (no full in-memory build) and are capped with a clear message above a documented limit; the cap works on Vercel's function limits
- [x] #6 Server tests (RLS row/amount visibility), e2e that downloads a file and checks rows
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Shared streaming source `src/lib/server/export/recordExport.ts` (reusable by LIT-17), endpoint `/data/export?<list params>&format=csv|xlsx`, Export menu on /data. CSV: UTF-8 BOM, `;` for lv and `,` otherwise, list values joined ` | `; XLSX via exceljs streaming WorkbookWriter. Cap 20 000 rows, refused with 413 before streaming (README "Export (CSV and XLSX)"). Masked amounts are empty and the amount headers say "amounts withheld for N records". Verified by unit tests, RLS server tests, route tests and `e2e/export.e2e.ts`. Not verified on a real Vercel deployment (local only); the lv `;` delimiter is unit-tested in csv.ts, not through the endpoint.
<!-- SECTION:NOTES:END -->
