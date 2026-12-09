# BATON log (agent-owned: append/Edit only)

Status: active

## Done

- Session 1: LIT-23 #1 row Deactivate/Restore on `/data` list, grid and table rows (`RowStatusAction.svelte`, list actions `deactivate`/`restore` with version guard, no redirect so the URL stays; 409 conflict and 403 shown in the page). Verified: check, eslint (prettier only flags the known .lix README), unit 407/407, new server test 5/5 and all `/data` server tests 55/55 on a 5441 postgres:17, client tests in /data and components 75/75, `e2e/record-soft-delete.e2e.ts` 5/5 (3 new). AC #1 ticked, LIT-23 Done. Not run: full server/e2e suites (step 12).

## Next step

2. LIT-24 schema + repo (see BATON.md Order step 2).
