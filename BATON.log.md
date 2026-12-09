# BATON log (agent-owned: append/Edit only)

Status: active

## Done

- Session 1: LIT-23 #1 row Deactivate/Restore on `/data` list, grid and table rows (`RowStatusAction.svelte`, list actions `deactivate`/`restore` with version guard, no redirect so the URL stays; 409 conflict and 403 shown in the page). Verified: check, eslint (prettier only flags the known .lix README), unit 407/407, new server test 5/5 and all `/data` server tests 55/55 on a 5441 postgres:17, client tests in /data and components 75/75, `e2e/record-soft-delete.e2e.ts` 5/5 (3 new). AC #1 ticked, LIT-23 Done. Not run: full server/e2e suites (step 12).
- Session 2: LIT-24 schema + repo. Migration `20261209160000_user_phone` (nullable `phone` on lit_user; no column grant needed). `admin.ts`: `createUser`/`updateUser` (case-insensitive `DuplicateUsernameError`, last-admin guard shared with `updateUserAccess`, a refused non-admin write is `ForbiddenError`), `listAdminUsers` adds colour/phone; `users.ts`: `updateOwnProfile` (name, phone, colour, avatar). New `users.rls.test.ts` (13 tests under runAs: admin create/edit, duplicate in any case incl. inactive users, non-admin/nobody 403, last admin, rename keeps sessions/history/login lookup, disable leaves picker and ends session, restore, self-edit, phone absent from lit_login_users/lit_resolve_user and every definer function's result). Verified: check, eslint (prettier only the known .lix README), unit 407/407, server repos+db 291/291 on a 5441 postgres:17. Not run: full server/e2e suites, rls-oracle, seeds load (step 12). Case-insensitive uniqueness is enforced in the repo (exact-case unique index is the DB backstop; no expression index, to avoid Prisma drift). `/settings` route still writes directly; step 3 switches it to `updateOwnProfile`.

## Next step

3. LIT-24 UI (see BATON.md Order step 3).
