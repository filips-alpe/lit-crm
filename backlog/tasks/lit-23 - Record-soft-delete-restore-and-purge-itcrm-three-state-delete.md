---
id: LIT-23
title: 'Record soft delete, restore and purge (itcrm three-state delete)'
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-09 20:15'
labels:
  - itcrm
  - records
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/SoftDelete.class.php
  - ~/projects/itcrm/classes/Data.class.php
  - src/lib/server/repos/records.ts
priority: high
type: feature
ordinal: 19000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm deletes in two stages: Delete sets Status -1 (logged in the change history, hidden unless "find deleted" is ticked), Restore sets it back to 1, and deleting an already-deleted row is a hard DELETE. lit-crm only hard-deletes records (`deleteRecord` in `src/lib/server/repos/records.ts`); `RecordStatus.INACTIVE` and the `includeDeleted` list option exist, but nothing in the app sets a record INACTIVE, so the "show deleted" toggle has nothing to show.

Add the soft-delete path as a record capability: deactivate, restore, then purge. Check RLS: an INACTIVE record must stay readable to those who could read it (and to the gateway only when ACTIVE, as today), deactivate and restore need WRITE, and history already records the status change (an UPDATE whose `changed` contains `status`).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Deactivate and Restore actions on the record page and list rows for users with WRITE; Delete on an ACTIVE record deactivates instead of destroying
- [x] #2 A deactivated record is hidden from the default list and shown with a deleted style when 'show deleted' is on; its detail page says it is deleted and offers Restore and Purge
- [x] #3 Purge (hard delete) is offered only for INACTIVE records and keeps the current cascade of project links and mentions
- [x] #4 The status change appears in the record history panel with a readable label (deleted / restored)
- [x] #5 RLS behaviour unchanged for the gateway (ACTIVE only); the exact oracle (scripts/rls-oracle.ts) still passes, including a deactivate/restore step
- [x] #6 Server, component and e2e tests; the existing hard-delete tests are updated
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-13 (soft delete and Changes) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).

Built on branch `soft-delete` (BATON sessions 4 to 6): repo `deactivateRecord` / `restoreRecord` / `purgeRecord` (`deleteRecord` is gone), record page actions `delete` (deactivates) / `restore` / `purge`, deleted banner with Restore and an in-page Purge confirm, faded list rows under "show deleted", history labels "deleted the record" / "restored the record" (en/lv), rls-oracle soft-delete probes. e2e `e2e/record-soft-delete.e2e.ts` covers deactivate, the default list hiding it, "show deleted" listing it faded, banner, history labels, restore, purge cancel and confirm, and the project-link cascade.

(Closed below) Left open (#1): list rows had no Deactivate / Restore buttons; the actions exist only on the record page. Rows only get the deleted style. Adding row actions is the remaining work before Done.

AC #1 (2026-12-09, baton session 1): `/data` list, grid and table rows show Deactivate (ACTIVE) or Restore (INACTIVE, under "show deleted") when the row's `canWrite` is set. `RowStatusAction.svelte` posts id + version to the list's own `deactivate`/`restore` actions (no redirect, so the URL with filters/page/sort stays); a stale version is a 409 shown in the page, a missing write grant a 403. Purge stays on the record page. Tests: `rowStatus.server.test.ts`, `RowStatusAction.svelte.test.ts`, table actions column, `e2e/record-soft-delete.e2e.ts` (row actions in list and table, stale row, reader without write).
<!-- SECTION:NOTES:END -->
