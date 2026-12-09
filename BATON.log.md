# BATON log (agent-owned: append/Edit only)

Status: active

Previous baton (concurrent-edit gaps + LIT-23 soft delete, sessions 1 to 7, done) is in git history up to `e9442a3`.

## Done

- Session 1 (step 1, branch `projects-ui` from `soft-delete` HEAD): `projects.ts` gains listProjects (code/description contains, sort code|newest, active first like /types, visible recordCount, canWrite from `lit_project_ids('write')`), getProjectById, createProject (creator from session, admin may name another), updateProject/deactivate/restore via `updateMany` (no RETURNING, so an assignee hand-off that loses sight does not fail), purgeProject (INACTIVE only; blocked with a count while any link exists, hidden ones included). Typed errors: DuplicateProjectCodeError, ProjectNotInactiveError, ProjectHasRecordsError; refusals map to ForbiddenError (route turns it into 403 in step 3). Migration `20261209100000_project_link_count`: definer `lit_project_link_count(pid)`, lit_app only, NULL for non-writers. Purge decision noted on LIT-20. New `projects.rls.test.ts` (21 tests incl. legacy): reader, creator, assignee, admin, outsider, nobody; duplicate code (also vs a hidden project); creator change admin-only; purge ACTIVE/linked/hidden-linked/forbidden. Verified on 5441: full server project 318/318 (one earlier run had a flaky `history.rls` cursor test that passed alone and on rerun), unit 327/327, `bun run check` 0 errors, eslint clean. `bun run lint` fails only at prettier on `BATON.md` (committed unformatted in HEAD; agents may not edit it) and the known lix README: owner may want to run prettier on BATON.md. Not verified: no routes/UI yet.

## Next step

2. LIT-20 history: `lit_project` capture trigger migration, history door, rls-oracle project step passes, DB tests for project history visibility (see BATON.md Order 2).
