---
id: LIT-25
title: 'Owner and footNote record columns, required project'
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-11 07:24'
labels:
  - itcrm
  - types
  - schema
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/docker/schema.sql
  - ~/projects/itcrm/classes/Data.class.php
  - prisma/schema.prisma
  - src/lib/fields/registry.ts
  - src/lib/schemas/types.ts
  - src/lib/forms/layoutImpact.ts
priority: high
type: feature
ordinal: 21000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Slimmed by the owner on 2026-12-09 (decision-recorded under backlog/decisions). The JSONB / unlimited-custom-fields design is dropped: types make do with the fixed record columns, and a new kind of record is a new type, not new storage.

`lit_record` gains exactly two columns:

- `footNote` (text, nullable): one more text column, offered to text fields in the type builder.
- `ownerId` (FK to `User`, nullable, Prisma relation `"Owner"`): offered to user fields.

A record with `ownerId` set is visible to its owner strictly alone: not admins, not the creator, not the assignee, not grantees, not the gateway. Its history and project links are equally hidden from everyone else. The owner has full write (edit, deactivate, restore, purge). Anyone who can write a record may set `ownerId` to any user (hand-off); after saving, the writer usually loses sight of the record, which is expected, not an error. Saved filters (LIT-21) follow the same rule with no special case. No grant scope is added for the owner.

The required-project layout option from the original ticket stays: `projects: 'optional' | 'required' | 'exactlyOne'` (default optional).

Every schema change respects the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for each new column, the history trigger and `lit_record_history` door, the rls-oracle, and the seeds extension (lit-crm-seeds) staying valid.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Decision recorded under backlog/decisions: JSONB / unlimited fields dropped and why, the two new columns, strict owner-only visibility with no admin bypass, the hand-off rule, no grant scope for the owner
- [x] #2 `lit_record` gains `footNote` (text, nullable) and `ownerId` (FK to User, nullable, relation `"Owner"`) in a non-destructive migration; both are granted to lit_app and lit_gateway and captured by history; text fields may write `footNote`, user fields `ownerId`
- [x] #3 A record with `ownerId` set is readable and writable by its owner only, for lit_app and lit_gateway, with no admin bypass (a RESTRICTIVE policy on every command); its history and project links are hidden from everyone else; no SECURITY DEFINER helper leaks it (project record counts exclude it for non-owners, purge blocking still counts it)
- [x] #4 The owner has full write: edit, deactivate, restore, purge
- [x] #5 Anyone who can write a record may set `ownerId` to any user; the save succeeds even when the writer can no longer see the record, and the writer is redirected to the list with a "handed to <name>" notice
- [x] #6 Owner and footNote are shown in the list, card and detail; history resolves `ownerId` to a user (LIT-18 refs) and labels both columns
- [x] #7 A layout option `projects: optional | required | exactlyOne` (default optional, existing types unchanged) is editable in the type builder; the record form and server action enforce it with a field-level error
- [x] #8 Existing types, the Franklin/Jefferson seeds and the extension renderers keep working; the rls-oracle (scripts/rls-oracle.ts) has an owner step and passes
- [x] #9 Unit, server (RLS) and Playwright tests (hand-off between two users, owner-only visibility including admin, required project); README 'How it works' updated for owner visibility; LIT-35 notes that mapping IDPerson to `ownerId` would hide those records from everyone but that person
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Step 9 (2026-12-09): e2e/record-owner.e2e.ts (admin hands a new record to bob: notice, admin creator gets 404 and no list row, bob opens, history names Bob, bob edits footNote; a bob-owned record hidden from admin/creator/assignee with project counts 0 vs 1; required project refused with a field error then saved). README 'How it works' covers owner visibility and the required-project rule; LIT-35 notes the IDPerson -> ownerId risk. Franklin/Jefferson seeds load on a fresh migrated DB (17 users, 26457 records). AC #8 left open: the seeds extension is not installed in this checkout, so its renderers were not exercised (oracle owner step passed in step 6).

Step 10 review (2026-12-09): AC #8 extension renderers checked: lit-crm-seeds (at SEEDS_REF 85d7a5b) installed with `bun run ext install ... --path extension` in a scratch detached worktree: `bun run check` 0 errors, its 44 test files / 270 tests pass (SEEDS_DIR set); seeds load (step 9) and the rls-oracle passes (step 6, rerun in step 10). Review fix: `lit_history_redact` (admin only, no app route) ignored the owner rule; migration 20261209140000_redact_owned_record makes a record owned by someone else (or its last known owner after purge) answer like an id without history; DB test and an oracle probe added. Recorded, not changed: `lit_record_owned_by_others()` is executable by lit_app (the restrictive link/mention policies need it), so raw SQL as lit_app could list ids of records owned by others; no app path exposes it.

2026-12-10 owner decision: the LIT-25 owner rule is REVERTED. lit_record.ownerId is a plain data field with no access meaning (no owner-only visibility, no hand-off, no owner-gated redact). Queued as BATON.md Order steps 1-10; decision-1 will be superseded by decision-2 (step 9).

2026-12-10 reversal (decision-2): ownerId is a plain field with no access meaning. The owner-only policies, the hand-off action and the owner-only redact are removed (migrations 20261211090000_owner_revert_sets, 20261211110000_owner_revert_functions); the column, its data and its GRANT SELECT stay. footNote, no custom-field storage and the required-project option stand.
<!-- SECTION:NOTES:END -->
