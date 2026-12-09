---
id: LIT-19
title: 'Record list: free-text search, period presets and field filters'
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-09 17:07'
labels:
  - itcrm
  - list
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/Data.class.php
  - ~/projects/itcrm/e2e/tests/filters.spec.ts
  - src/lib/records/listQuery.ts
  - src/lib/server/repos/records.ts
priority: high
type: feature
ordinal: 15000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm's Data screen is mostly a query tool: a top-bar search (every word must match somewhere in IDDoc, TextOrder, TextType, PlaceTaken, PlaceDone, Note, BookNote, PriceNote, person/operator login, order code, type code), period presets (all, today, yesterday, week, month, year, tomorrow, next week, next month, future, past) and a 14-criterion filter panel (ID, document id, date range, person, operator, order, type, free-text columns, sum, hours, total, price note). lit-crm's `/data` list only has type tabs, a correspondent text filter, an include-deleted toggle and createdAt sort (`src/lib/records/listQuery.ts`).

Add the missing query surface as URL-driven list state so the list page and the infinite-scroll `/data/records` endpoint stay in sync (the existing `parseRecordListQuery` / `recordListParams` pair).

Type capability angle: a type's layout decides which columns are searchable and filterable (every text column its fields write to), instead of a hard-coded column list.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A search box on /data matches records where every whitespace-separated word occurs (case-insensitive) in at least one text column that the record type's layout writes to, or in the type code, project codes, creator or assignee username/name
- [x] #2 Period presets (all, today, yesterday, last 7 days, month, year, tomorrow, next 7 days, next 30 days, future, past) filter on a selectable date basis: record `date` or `createdAt`
- [x] #3 Field filters: id, type (multi), project (multi), creator, assignee, text-contains per text column, and exact/range filters on sum, hours and total
- [x] #4 Filters on sum, hours and total go through the amounts door (view lit_record_amount) so a user whose grant hides amounts cannot learn a hidden amount by filtering (no amount oracle); covered by a server test using runAs
- [x] #5 All filters are encoded in the URL (parseRecordListQuery / recordListParams) and the list, /data/records and the prev/next neighbours share one WHERE builder
- [x] #6 Unit tests for query parsing, server tests for the repo (incl. RLS visibility), Playwright e2e ported from itcrm e2e/tests/filters.spec.ts (one case per criterion, empty result, combined filter)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-10 (Data list, filters, Excel export) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).

Step 14: e2e/record-filters.e2e.ts (10 cases, ported from itcrm filters.spec.ts): search (case-insensitive, every word; note/person/project code/type code), period presets on record date and on createdAt via the basis toggle, field filters id, types (multi), project, creator, assignee, text-contains (note), exact sum and hours/total ranges, empty result, combined search+period+type+assignee. 44/44 passed with --repeat-each=4 on a throwaway postgres:17 (5441). AC #4 by records.list.rls.test.ts (step 12), AC #5 by step 11.
<!-- SECTION:NOTES:END -->
