---
id: LIT-26
title: >-
  Bulk actions on records: multi-select, select all matching, change field, copy
  to project, duplicate
status: Done
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - list
  - records
milestone: m-2
dependencies:
  - LIT-19
  - LIT-23
references:
  - ~/projects/itcrm/classes/Data.class.php (CheckRow
  - AddAllSelected
  - ChangeSelected)
  - ~/projects/itcrm/js/main.js
priority: medium
type: feature
ordinal: 22000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm users tick rows (selection survives paging, kept in the session), can "select all" rows matching the current filter, then apply one action to all of them: copy the rows into another order (copies get a new AddDate/Date), or replace / prepend / append a value on one field. A single row can also be copied. lit-crm has no multi-select and no duplicate.

Selection state in itcrm is session-wide and `ChangeSelected` builds SQL from request strings; do not port that. Implement selection client-side (ids, or "all matching this query" as a server-resolved set) and apply each action through the normal repo functions so RLS and history still apply per record. Each action must report which records were skipped because the user lacks WRITE.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Row checkboxes on /data with a selection bar showing the count; the selection survives infinite-scroll loading; 'select all N matching' resolves server-side from the current query (capped, with the cap shown)
- [x] #2 Bulk set / prepend / append / replace of one text field chosen from the layout of a single type (disabled for mixed-type selections); the value is validated by the field's schema
- [x] #3 Bulk 'add to project' and 'remove from project' using the existing link rules (record WRITE and the right to use the project)
- [x] #4 Duplicate record (single or bulk): copies the layout fields and project links into new records owned by the current user, with fresh createdAt, no history carried over
- [x] #5 Bulk deactivate/restore once LIT-23 lands
- [x] #6 The result lists successes and per-record failures (forbidden, validation); nothing is partially applied inside one record
- [x] #7 Server tests under runAs for a restricted user, e2e for select, apply and duplicate; each changed record appears in its own history
- [x] #8 The bulk bar is a `bulk` placement of the existing record-action extension point (`RecordAction.placement`, src/lib/extensions/types.ts), so a type or extension can contribute actions without core changes; the built-in actions above use the same mechanism
<!-- AC:END -->

## Implementation notes

Built-in bulk and detail actions are registered through `src/extensions/recordActions.ts` (ids `core-bulk`, `core-duplicate`); `BulkActionProps.list` carries the list's text fields, includeDeleted and projects. One form action per operation on `/data` (`bulkField`, `bulkProject`, `bulkDeactivate`, `bulkRestore`, `bulkDuplicate`). The failed list shows record ids, not titles. Verified: check, eslint, unit 459, client bulk tests, server `/data` 69+4, e2e/bulk.e2e.ts.
