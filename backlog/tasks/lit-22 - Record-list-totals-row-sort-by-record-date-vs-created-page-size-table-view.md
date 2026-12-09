---
id: LIT-22
title: 'Record list: totals row, sort by record date vs created, page size, table view'
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-09 17:24'
labels:
  - itcrm
  - list
milestone: m-2
dependencies:
  - LIT-19
references:
  - ~/projects/itcrm/classes/Data.class.php
  - src/lib/records/listQuery.ts
  - src/lib/server/db/amounts.ts
priority: medium
type: feature
ordinal: 18000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm's Data screen shows Sum, Hours and total price for the whole filtered set (not just the loaded page), a record counter, a sort toggle between record date and add date, a page-size picker (50-1050) and a dense table. lit-crm's list is infinite scroll with a fixed page size of 25, createdAt sort, and a grid/list view toggle.

Add the aggregate row and the missing sorting and density controls. Totals must come from the same filtered WHERE as the list and respect amount masking (use `lit_record_amount`; masked amounts are excluded and flagged, never silently counted as zero).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The list shows the count and the totals of sum, hours and total for the full filtered set, computed in SQL from the same WHERE as the list; records with masked amounts are excluded and the total is marked partial
- [x] #2 Sort by record `date` or `createdAt`, asc/desc, in the URL; prev/next neighbours follow the same order
- [x] #3 Selectable page size (25/50/100/250), kept in the URL or per-user settings
- [x] #4 A compact table view whose columns come from the type layout (a mixed-type list shows the common columns)
- [x] #5 Tests: server (totals equal an independent SUM, masked case), unit (query parsing), e2e (totals change when a filter changes)
<!-- AC:END -->
