# BATON: LIT-20 projects UI, then slim LIT-25 (footNote, owner, required project)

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

## Owner decisions (2026-12-09)

- Order: LIT-20 first, then a slimmed LIT-25. LIT-25's JSONB / unlimited-fields design is dropped: types make do with the fixed record columns; a new kind of record is a new type, not new storage.
- LIT-25 adds exactly two columns to `lit_record`: `footNote` (text, nullable) and `ownerId` (FK to `User`, nullable, Prisma relation name `"Owner"`).
- A record with `ownerId` set is visible to its owner **strictly alone**: not admins, not creator, not assignee, not grantees, not the gateway. Its history and project links are equally hidden from everyone else.
- The owner has full write: edit, deactivate, restore, purge.
- Anyone who can write a record may set `ownerId` to any user (hand-off). After saving, the writer usually loses sight of it; that is expected, not an error.
- Slim LIT-25 keeps the required-project layout option (ticket AC #4).

## Why, and the rules

- LIT-20 (`backlog/tasks/lit-20 - Projects-UI-...md`): its acceptance criteria are the spec, except AC #6's calendar part (belongs to LIT-30). Projects stay their own model, not records (owner decision 2026-11-20).
- LIT-25 (`backlog/tasks/lit-25 - Extensible-record-fields-...md`) is rewritten in step 5 to the owner decisions above; the rewritten ACs are then the spec.
- Branches: steps 1 to 4 on `projects-ui`, created in step 1 from the `soft-delete` HEAD (`soft-delete` is not merged yet). Steps 5 to 10 on `record-owner`, created in step 5 from the `projects-ui` HEAD. Touch no other branch.
- Local only: no push, no deploy, no production or Neon database, never read or print env files.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md).
- Schema changes follow the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for each new column, the history trigger and `lit_record_history` door, `scripts/rls-oracle.ts`, and the seeds extension (`../lit-crm-seeds`, Franklin/Jefferson) still loading.
- Writes stay inside the scoped `prisma` client (`src/lib/prisma.ts`), which forbids interactive `$transaction(async tx => ...)`: atomicity comes from one Prisma operation (nested writes) or `$transaction([...])`. Keep the version guard (`expectedVersion`) and soft-delete behaviour from the previous baton.
- Browser dialogs (`confirm()`) are never used; confirms are in the page.

## Design (decided)

LIT-20 projects:
- Repo `src/lib/server/repos/projects.ts` gains list (filter code/description contains, sort code or newest, visible record count), create, update, deactivate, restore, purge. A duplicate code is a typed error the form shows on the code field. Creator comes from the session; only an admin may change it. A refused write (RLS) surfaces as 403, never 500.
- Purge only from INACTIVE, and refused while any record is linked, including links the user cannot see (a hidden owned record still blocks). The error gives a count, nothing else. Write that decision into the ticket's notes.
- History: a capture trigger on `lit_project` in a new migration, a door for reading project history under the same visibility as the project, the rls-oracle extended. The project page shows it with `RecordHistory.svelte` (generalise its props if needed; record pages must not change).
- UI: `/projects` list consistent with `/types`, create/edit form, one-click deactivate/restore, purge behind an in-page confirm, entry in `src/lib/extensions/nav.ts`. Project colour colours its chip in the record list (`ProjectChips.svelte`).

LIT-25 slim:
- `footNote` joins the text kind's columns in `src/lib/fields/registry.ts`; `ownerId` joins the user kind's columns. History captures both; the history panel resolves `ownerId` to a user like assignee (LIT-18 refs mechanism).
- Owner RLS: a RESTRICTIVE policy on `lit_record` for every command and both `lit_app` and `lit_gateway`, `USING ("ownerId" IS NULL OR "ownerId" = lit_current_user_id())`, with no admin bypass; the owner is added to the permissive read/write paths (`lit_record_ids(...)` or equivalent) so an owner who is not creator/assignee/grantee still sees and writes it. The `lit_record_history` door and `lit_project_record` visibility apply the same rule. Any SECURITY DEFINER helper that returns record data or counts is checked so it cannot leak an owned record (project record counts must not include it for non-owners; purge blocking may count it).
- Hand-off write path: inserting or updating a row the writer cannot read back fails under RLS if Prisma returns it. Step 6 first proves on the 5441 container which form works (for example: client-generated id, `$transaction([create or update without ownerId, updateMany setting ownerId])`, or a narrow SECURITY DEFINER function), then uses it only when the new `ownerId` is someone else. The route then redirects to the list with a "handed to <name>" notice.
- Required project: a layout option `projects: 'optional' | 'required' | 'exactlyOne'` (default optional, so existing types are unchanged), enforced by the record form and the server action with a field-level error, editable in the type builder.
- Not in scope: JSONB fields, more generic columns, LIT-19 search, the LIT-35 importer. Step 9 adds a note to LIT-35 that mapping IDPerson to `ownerId` would hide those records from everyone but that person, so the owner must confirm that mapping.

## Order

1. LIT-20 repo: create branch `projects-ui`; list/create/update/deactivate/restore/purge in `projects.ts` with DB tests (RLS: reader, creator, assignee, admin, outsider; duplicate code; creator change admin-only; purge refuses ACTIVE and linked; 403 mapping).
2. LIT-20 history: `lit_project` capture trigger migration, history door, rls-oracle project step passes, DB tests for project history visibility.
3. LIT-20 routes + UI: `/projects` list, form, deactivate/restore/purge, history panel, nav entry, colour chips in the record list; en/lv keys; component and route tests.
4. LIT-20 e2e `e2e/projects.e2e.ts`: create, edit validation (duplicate code), deactivate/restore, purge, restricted user. Tick verified ACs on LIT-20; set Done only if all pass (AC #6 counts as met without the calendar part, noted in Implementation Notes).
5. LIT-25 rewrite + schema: create branch `record-owner`; rewrite LIT-25 description and ACs to the owner decisions; record the decision in `backlog/decisions` (via the backlog CLI if it supports decisions, else a markdown file there); migration adding `footNote` and `ownerId` with grants and history capture; registry columns; Prisma relation `"Owner"`; existing tests and seeds pass.
6. Owner RLS: restrictive policy, owner in read/write paths, history door, project-link visibility, definer-helper audit; prove and implement the hand-off write path; DB tests (owner reads and writes; admin, creator, assignee, grantee, gateway cannot; history and links hidden; hand-off from creator to another user succeeds and hides it); rls-oracle owner step passes.
7. Owner + footNote UI: builder offers `ownerId` for user fields and `footNote` for text fields; list/card/detail show them; history labels; hand-off redirect with notice; en/lv; component and route tests.
8. Required-project layout option: schema in `src/lib/schemas/types.ts`, builder control, form and server-action enforcement with a field error; `layoutImpact` unaffected for existing types; tests.
9. LIT-25 e2e (hand-off between two users, owner-only visibility including admin, required project) against 5441; Franklin/Jefferson seeds load; README "How it works" updated for owner visibility; LIT-35 note from Design; tick verified ACs on LIT-25.
10. Fresh-eyes review of both branches against "Design" and "Owner decisions": fix or record gaps, run unit, client and full server projects plus the e2e specs touched, then set `Status: done` in the log.
