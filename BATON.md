# BATON: finish LIT-23, then LIT-24 users, LIT-28 schedulable types, LIT-29 templates (toward the LIT-35 import)

Each run is a fresh session that does ONE step, then stops. The runner starts
the next run. Never do two steps in one run.

## How to run a step

1. Read this file, `BATON.log.md`, `AGENTS.md`, `CLAUDE.md`. Read only the code the step names.
2. Do the single "Next step" in the log. Nothing else. Work solo, no subagents.
3. Verify with a timeout on each: `bun run check`, `bun run lint`, `bunx vitest run --project unit`, plus the step's own check. Tests that touch the database use a throwaway `postgres:17` container on `127.0.0.1:5441` (start it, apply migrations with a `DIRECT_URL`/`DATABASE_URL` override, stop it after). Port 5433 belongs to another project: never use it, and never touch any other database. e2e runs set `E2E_DATABASE_URL` to the 5441 container.
4. Update `BATON.log.md` only, never this file: append one "- Session N: ..." line under "## Done" (what was verified, what was not) and Edit "## Next step" to the next item in Order. When Order is exhausted set `Status: done`. Do this before committing.
5. Commit everything in ONE commit ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git status --porcelain` must then be empty. Report in 2 lines and stop.

If verification fails and you cannot fix it, do NOT commit; write what failed under "Next step" and stop (the runner halts).

If a step needs an owner decision this file does not settle, do NOT guess: write the question under "Next step" and stop.

Known noise: `bun run lint` warns on `project.inlang/.lix/README.md` (pre-existing, leave it).

## Owner decisions (2026-12-09, second baton)

- Direction: work toward the LIT-35 itcrm import. First finish LIT-23 (AC #1, list-row actions), then LIT-24, LIT-28, LIT-29. The file tickets (LIT-31/33) and LIT-35 itself are not in this baton.
- LIT-29 templates are records of a built-in `record-template` type with the `system` flag (added to `lit_seed_system_types()`), not a per-record flag and not a new `RecordStatus`. A template holds a label, the target type and a snapshot of the field values and project links. Prefilling copies the snapshot.
- LIT-28 time zone: store UTC; show times in the **browser's** zone; overdue is computed against now (UTC). No schema change and no per-user setting. Server-rendered text uses `Europe/Riga` until the client hydrates.
- Unchanged from the previous baton: develop on `main`, the LIT-25 owner rule applies everywhere with no special case, the URL is the list's source of truth.

## Why, and the rules

- The tickets' acceptance criteria are the spec: LIT-23 (`backlog/tasks/lit-23 ...`, only AC #1 left), LIT-24, LIT-28, LIT-29, as refined by "Owner decisions" and "Design" here.
- Branch: all steps commit on `main`. Create no branches and touch no other branch.
- Local only: no push, no deploy, no production or Neon database, never read or print env files.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md).
- Schema changes follow the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for each new `lit_record` column, the history trigger and `lit_record_history` door, `scripts/rls-oracle.ts`, and the seeds extension (`../lit-crm-seeds`, Franklin/Jefferson) still loading. `prisma/seed.ts` must keep calling `lit_seed_system_types()` after its wipe.
- Writes stay inside the scoped `prisma` client (`src/lib/prisma.ts`), which forbids interactive `$transaction(async tx => ...)`: atomicity comes from one Prisma operation (nested writes) or `$transaction([...])`. Keep the version guard (`expectedVersion`), soft-delete behaviour and the LIT-25 hand-off path.
- Amounts (`sum`, `hours`, `total`) are read only through `lit_record_amount`; never copy them into a text column or anywhere else a masked reader could see them.
- Browser dialogs (`confirm()`) are never used; confirms are in the page.

## Design (decided)

LIT-23 #1:

- List rows (`/data` list and the table view) get Deactivate (ACTIVE rows) and Restore (INACTIVE rows under "show deleted") for users who can write the row, through the existing repo functions and the version guard. Purge stays on the record page only. After the action the list keeps its URL (filters, page, sort).

LIT-24 users:

- Migration: nullable `phone` on `User`. `lit_login_users` / `lit_resolve_user` and any other login-picker or gateway-facing function must not return it; a DB test proves it.
- Repo (extend `src/lib/server/repos/admin.ts` or a new `users.ts`): admin `createUser` / `updateUser` (username unique case-insensitively, a typed duplicate error the form shows on the field; name, colour, phone, isAdmin, status), and self-edit of name, phone, colour, avatar. The existing guards stay: only an admin changes username, status or isAdmin; the last active admin cannot be disabled or demoted. A refused write surfaces as 403, never 500.
- Disabled = `status` INACTIVE: gone from the login picker, sign-in refused, existing sessions of that user end on their next request. Restore brings it back. Sessions and history reference the user id, so renaming changes nothing else (test it).
- UI: `/admin` gains a user create form and per-user edit (username, name, phone, colour, status, isAdmin); `/settings` gains name and phone next to colour and avatar. en/lv.

LIT-28 schedulable types:

- A type is schedulable when its layout writes to `start` (from `src/lib/fields/registry.ts`; no flag). One pure module holds the rules, used by the record form and the server action: `start` set requires an assignee; `end` not before `start`; a 00:00 time or the all-day toggle sets `allDay`; clearing `start` clears `end` and `allDay`. Field-level errors, en/lv. Non-schedulable types are unchanged.
- A pure `scheduleState(start, now)` gives `upcoming` / `overdue` / none; rows, cards, the table view and the detail page show it with colour plus text (accessible). Times are formatted in the browser zone (shared helper; `Europe/Riga` during SSR).
- Reminders strip on `/data` and the fallback dashboard: per assignee the earliest pending reminder (`start` set, record ACTIVE, non-system type), overdue first, plus "All". One SQL query under the session's RLS, so owned and unreadable records never count. Selecting an entry sets new URL params (`assignee` already exists; add `scheduled=1`) handled by the shared WHERE builder, so list, `/data/records`, neighbours and totals follow.

LIT-29 templates:

- `lit_seed_system_types()` gains `record-template` (system, by migration): label -> `title` (required; labels need not be unique), snapshot -> `text` as JSON `{ typeId, fields, projectIds }` with only the non-amount layout fields; the amount fields the target layout writes go into the template record's own `sum` / `hours` / `total` columns so the amount door masks them as for any record. Never in the snapshot: id, creator, createdAt, version, status.
- Pure helpers: record values -> snapshot, snapshot -> form prefill (dropping fields the target layout no longer has, or projects the user cannot read). Saving a template skips required-field validation (it is a `record-template` record, whose only required field is the label).
- Visibility is the ordinary record rules: private to the creator, shared by grants (a `hideAmounts` grant hides the amounts), owner rule unchanged, gateway sees nothing of it as of any system type it cannot read. Templates are excluded from the default list, search, totals and dashboard by the existing `system` flag; choosing `record-template` in the `/data` type filter is the "templates" filter (AC #1). Verify the dashboard and the reminders strip skip system types.
- UI: "Save as template" on the record page (prompts for the label in the page), a "from template" picker on the new-record form listing templates whose `typeId` is the chosen type, prefilling layout fields and project links. Saved-filter-like management is not required; templates are edited, deleted and restored as records.

Not in scope: LIT-26 bulk actions, LIT-27 export, LIT-30 calendar, LIT-31/32/33 files, LIT-35 import, LIT-10/LIT-12 auth.

## Order

1. LIT-23 #1: Deactivate/Restore on `/data` list rows and table-view rows (write permission, version guard, URL kept); component tests and an extension of `e2e/record-soft-delete.e2e.ts`; tick AC #1, set LIT-23 Done.
2. LIT-24 schema + repo: `phone` migration; login-picker functions do not expose it (DB test); admin create/update with case-insensitive duplicate error, self-edit of name/phone/colour/avatar, existing guards kept; server tests under runAs (admin writes, non-admin refused as 403, last-admin guard, rename keeps sessions and history).
3. LIT-24 UI: `/admin` create and edit user forms with field errors, disable/restore, `/settings` name and phone; disabled user's sign-in refused and session ended; en/lv; component and route tests.
4. LIT-24 e2e `e2e/users.e2e.ts`: create, duplicate username, disable (cannot sign in, gone from picker), restore, rename then sign in; tick verified ACs, set Done if all pass.
5. LIT-28 rules: schedulable detection, the pure rules module and `scheduleState`, wired into the record form and the server action with field errors (en/lv); browser-zone formatting helper; unit tests for every rule and the zone helper, a route test for the action.
6. LIT-28 strip query and filters: earliest pending reminder per assignee under RLS (ACTIVE, non-system, owned records excluded), `scheduled=1` in `parseRecordListQuery` / `recordListParams` and the shared WHERE builder; unit and server tests (RLS, owner rule, inactive excluded).
7. LIT-28 UI: state badge on rows, cards, table view, detail; reminders strip on `/data` and the fallback dashboard driving the URL; en/lv; component tests.
8. LIT-28 e2e `e2e/reminders.e2e.ts`: create a schedulable record (assignee required error, end-before-start error), an overdue record shows overdue, strip entry filters by assignee; tick verified ACs, set Done if all pass.
9. LIT-29 model: migration adding `record-template` to `lit_seed_system_types()`; pure snapshot/prefill helpers; repo save/list-by-target-type (unit and server tests under runAs: private to creator, shared by grant, `hideAmounts` grant hides amounts, gateway cannot see, owner rule unchanged; excluded from default list, totals, dashboard, strip); rls-oracle passes.
10. LIT-29 UI: "Save as template" on the record page with an in-page label prompt, "from template" picker on the new-record form; en/lv; component tests for the picker and route tests for both actions.
11. LIT-29 e2e `e2e/templates.e2e.ts`: save as template (a required field left empty), not in the default list, visible under the `record-template` type filter, create a record from it with fields and projects prefilled; README documents the representation; tick verified ACs, set Done if all pass.
12. Fresh-eyes review of the LIT-23/24/28/29 work against "Design" and "Owner decisions": fix or record gaps on the tickets, run unit, client and full server projects, rls-oracle, the seeds extension load and the full e2e suite, then set `Status: done` in the log.
