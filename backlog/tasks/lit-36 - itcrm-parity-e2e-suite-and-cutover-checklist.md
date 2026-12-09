---
id: LIT-36
title: itcrm parity e2e suite and cutover checklist
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-11-20 15:54'
labels:
  - itcrm
  - e2e
  - migration
milestone: m-2
dependencies:
  - LIT-35
  - LIT-19
  - LIT-20
  - LIT-21
  - LIT-22
  - LIT-23
  - LIT-24
  - LIT-26
  - LIT-27
  - LIT-28
  - LIT-29
  - LIT-30
references:
  - ~/projects/itcrm/e2e/tests/filters.spec.ts
  - ~/projects/itcrm/e2e/tests/login.spec.ts
  - ~/projects/itcrm/e2e/tests/types.spec.ts
  - ~/projects/itcrm/e2e/model/machine.ts
  - e2e/fixtures.ts
priority: medium
type: feature
ordinal: 32000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The definition of done for "itcrm could run on lit-crm": port itcrm's Playwright coverage (xstate model `e2e/model/machine.ts` with ~44 transitions, `filters.spec.ts` with 24 filter cases, login rejection cases, types validation) to lit-crm's e2e harness (`e2e/fixtures.ts`, per-worker databases) running against the imported itcrm fixture, and write the cutover checklist.

Every itcrm screen or transition ends up as exactly one of: a passing lit-crm test, or a line in a 'dropped on purpose' list (for example the removed supplier/warehouse, invoices, TCPDF, Noma, instructions page, password login) agreed with the owner.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 e2e/itcrm-parity/ holds specs (or a model-based spec) covering login (valid, unknown, disabled), data add/edit/validation/copy/delete/restore, every filter and period case, saved filters, totals, sort toggle, reminders strip, calendar day/week, templates, bulk edit, export, projects, users, types, history panel
- [ ] #2 A traceability table in docs maps each itcrm e2e test and machine transition to its lit-crm test or to a dropped-on-purpose entry
- [ ] #3 The suite runs on the imported itcrm fixture (LIT-35) with `bun run test:e2e`, and in CI form
- [ ] #4 A cutover checklist in docs: freeze itcrm, run the import on a copy, verify counts and sums, run the parity suite against the copy, parallel-run period, rollback (itcrm stays read-only), DNS/URL switch, who signs off
- [ ] #5 Owner sign-off recorded in the ticket notes before the milestone is closed
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-15 (parity e2e suite) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).
<!-- SECTION:NOTES:END -->
