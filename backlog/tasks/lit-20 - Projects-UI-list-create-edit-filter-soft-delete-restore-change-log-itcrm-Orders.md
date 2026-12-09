---
id: LIT-20
title: >-
  Projects UI: list, create, edit, filter, soft delete/restore, change log
  (itcrm Orders)
status: Done
assignee: []
created_date: '2026-11-20 15:52'
updated_date: '2026-12-09 15:00'
labels:
  - itcrm
  - projects
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/Orders.class.php
  - ~/projects/itcrm/templates/Orders/index.tpl
  - prisma/schema.prisma
  - src/lib/server/repos/projects.ts
priority: high
type: feature
ordinal: 16000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm's Orders screen (code, description, colour, status, creator, diff history, filter by code/description, sort by code or newest, soft delete/restore/hard delete) maps to lit-crm `Project`. The model, RLS and grants exist (a project is readable through grants, writable by its creator, assignee and admins) but there is no `/projects` route: projects can only be linked from a record form (`ProjectMultiselect`) or targeted by a grant, and `prisma.project.create/update/delete` is only called from the seed. Project edits are also not in `lit_history` (the triggers cover only `lit_record` and `lit_project_record`).

itcrm Orders map onto lit-crm's existing project concept; projects stay their own model and are not records of a type (owner decision 2026-11-20). Build the screen, add it to the nav (`src/lib/extensions/nav.ts`) and extend history to projects.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 List /projects with code, description, colour, status, creator, assignee, record count; filter by code and description (contains); sort by code or newest; list behaviour consistent with /types
- [x] #2 Create and edit form (code unique with a field-level error, description, colour, assignee); creator is set from the session user and only an admin can change it
- [x] #3 Deactivate (status INACTIVE) and restore are one click each; permanent delete only from the deactivated state, with the behaviour for linked records (block or cascade) decided and noted on the ticket
- [x] #4 Rows and actions honour RLS: a user sees only projects they may read, edit/delete is shown only to creator, assignee and admins, a refused write is a 403 not a 500
- [x] #5 Project changes are captured in lit_history (new trigger, lit_record_history door and rls-oracle updated) and shown in a history panel on the project page, reusing RecordHistory
- [x] #6 Project colour is used where itcrm used it: project chip colour in the record list and, with the calendar ticket, event colour
- [x] #7 Server tests (repo + RLS), component tests, Playwright e2e for create, edit validation, deactivate/restore, and a restricted user
- [x] #8 Builds on the existing lit-crm `Project` model (`lit_project`, `lit_project_record`, project-scoped grants, `lit_visible_project_ids()`); projects are not turned into records (owner decision 2026-11-20)
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Purge decision (2026-12-09): permanent delete is allowed only from INACTIVE and is BLOCKED (never cascades) while any record is linked to the project, including links the acting user cannot see (hidden records, records without a grant). The refusal gives only the link count (narrow definer function lit_project_link_count, callable by lit_app, returns NULL to anyone who may not write the project). Repo: src/lib/server/repos/projects.ts (purgeProject, ProjectHasRecordsError).

AC #6 counts as met without its calendar part (event colour), which belongs to LIT-30: project colour already colours the project chips in the record list (ProjectChips.svelte). Verified 2026-12-09: e2e/projects.e2e.ts (create, edit with duplicate-code field error, history panel, list filter/creator/assignee/count, one-click deactivate/restore, purge from INACTIVE behind the in-page confirm and blocked with a count while linked, restricted user: grant-read is read-only, no grant is hidden and 404, a forged write is 403) plus the full e2e suite 23/23 on a throwaway postgres:17; server tests (repo, RLS, history door, routes) and component tests from steps 1 to 3.
<!-- SECTION:NOTES:END -->
