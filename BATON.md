# BATON: revert the ownerId access rule (ownerId is a plain field), then make RLS and the oracle fast

Each run is a fresh session that does ONE step, then stops. The runner starts
the next run. Never do two steps in one run.

## How to run a step

1. Read this file, `BATON.log.md`, `AGENTS.md`, `CLAUDE.md`. Read only the code the step names.
2. Do the single "Next step" in the log. Nothing else. Work solo, no subagents.
3. Verify with a timeout on each: `bun run check`, `bun run lint`, `bunx vitest run --project unit`, plus the step's own check. Tests that touch the database use a throwaway `postgres:17` container on `127.0.0.1:5441` (start it, apply migrations with a `DIRECT_URL`/`DATABASE_URL` override, stop it after). Port 5433 belongs to another project: never use it, and never touch any other database. e2e runs set `E2E_DATABASE_URL` to the 5441 container. Any other throwaway container (MinIO, MariaDB) binds `127.0.0.1` only, on ports 9100+ or 3407, and is stopped after.
4. Update `BATON.log.md` only, never this file: append one "- Session N: ..." line under "## Done" (what was verified, what was not) and Edit "## Next step" to the next item in Order. When Order is exhausted set `Status: done`. Do this before committing.
5. Commit everything in ONE commit ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git status --porcelain` must then be empty. Report in 2 lines and stop.

If verification fails and you cannot fix it, do NOT commit; write what failed under "Next step" and stop (the runner halts).

If a step needs an owner decision this file does not settle, do NOT guess: write the question under "Next step" and stop.

Known noise: `bun run lint` warns on `project.inlang/.lix/README.md` (pre-existing, leave it). Full parallel vitest runs have shown load flakes in `context.test.ts` / `history.test.ts`; re-run those files alone before calling them failures.

## Owner decisions (2026-12-10, third baton)

- Scope and order: LIT-27, LIT-26, LIT-30, LIT-31, LIT-33, LIT-32, then LIT-35. Not in scope: LIT-34, LIT-37, LIT-36, LIT-17, LIT-9/10/12.
- Files are records (LIT-31/32/33): each uploaded file is a record of a built-in system `file` type, not a new table and not a new `lit_record` column (decision-1 stands: no custom-field storage).
- Remote storage backend: S3-compatible (`@aws-sdk/client-s3`, presigned GET after the authorisation check), plus a local-disk backend; chosen by env. No live bucket is ever used; S3 is tested against a mocked client (or a throwaway local MinIO).
- ~~LIT-35 `IDPerson` maps to `ownerId` (owner confirmed, despite decision-1's warning: those records become visible to that person alone). The dry run reports how many records become owner-only, per person.~~ (superseded 2026-12-10 below: the mapping stays, the owner-only meaning goes)
- LIT-35 text-field mapping (fixed): TextOrder -> `title`, TextType -> `description`, PlaceTaken -> `from`, PlaceDone -> `to`, Note -> `note`, BookNote -> `text`, PriceNote -> `footNote`, IDDoc -> `unit`. The generated itcrm layout labels each column with its itcrm name. A value that cannot be stored is an anomaly in the dry run, never dropped silently.
- LIT-35 status mapping (owner confirmed after run 7): for Data, Types, Orders and Filters, itcrm Status 1 -> ACTIVE, Status 0 and -1 -> INACTIVE. Status 0 rows (hidden in itcrm, e.g. fixture Data #16–18) are imported as INACTIVE, not skipped. Data Status 10 stays a `record-template` record as described above.
- Unchanged: develop on `main`; the URL is the list's source of truth; the record-template and saved-filter representations stay as the README describes.

## Owner decision (2026-12-10, fourth baton)

- REVERT of the LIT-25 owner decision (`backlog/decisions/decision-1`), owner's words: "ownerId does not mean any kind of ownership, it's just a field." `lit_record."ownerId"` stays as a plain data column with its data, including the itcrm `IDPerson` -> `ownerId` import mapping as a plain value. Remove EVERY rule that gives it access meaning: `owner_only` policies, the owner arm and "drop owned record from every other arm" in `lit_record_ids`, `lit_record_owned_by_others()`, `lit_record_hand_off` and the hand-off UI/action, admin `lit_history_redact` only as owner (back to plain admin), the "admin shortcut cannot reach a file of someone else's owned record" parts of the file-type RLS, the dry run's owner-only counts, tests and oracle modelling of owner visibility. Never edit an applied migration; add a new one. File rules are changed by the second decision below, in their own step.
- Why: Franklin oracle seed took 27 min, 0 mismatches; 621 s in 1 910 single-row mention/link inserts (0.27-0.36 s each, RLS WITH CHECK builds whole id sets through SECURITY DEFINER set functions), `ownerStep` 11.8 min, history phase 7.5 min (`lit_record_history` 1.2 s/call), amounts view 3.1 s/call. The owner says 30 min is unacceptable. This revert removes the owner sets and `ownerStep`; the rest is the open decision below.

## Owner decision (2026-12-10, fourth baton, second): files use their own permissions

- ~~LIT-31 rule: "a file with a parent (`recordId`) is readable/writable/amount-readable exactly when the parent is; the file's own creator, assignee, grants and links give nothing"; an unlinked project file is its creator's.~~ Superseded.
- New rule: a file's access comes from the normal record arms in `lit_record_ids` applied to the file itself: admin, its creator/assignee (not hidden), grants by type/person/record/project, and the projects it is linked to (owner: "if the file is part of a project that I have access to, I can see it"). The "unlinked project file is its creator's" arm is just the normal creator arm.
- CONFIRMED by the owner 2026-12-10: files get basic row permissions like any record; access to the parent record does NOT grant access to its files.
- Kept: hidden files are admin-only (like any record), the gateway never sees a file, no file attached to a file, no record changes into or out of the `file` type, deleting a record deletes its files.
- Likely to go away (step 1 must confirm): `lit_record_unreadable_files` and the `file_readable` restrictive policies, since the normal policies then cover files. Amount reads of a file follow the same normal rules.

## Owner decision (2026-12-10, fifth baton): oracle step order

- Step 5 is accepted with "0 mismatches outside files" (328, all file rows; HEAD baseline 701 with the same file categories) and committed as is.
- Run Order step 7 BEFORE step 6. Step 7's check (10 seeds, `--mutate` smoke, 0 mismatches) is strict; step 6 then runs after it with its own strict 0, so file mismatches never hide a missed owner door. Order after step 5: 7, 6, 8, 9, 10, 11, 12.

## Open owner decisions (do NOT guess, do NOT queue work for them)

- A or B for the remaining slowness: (A) a point-check function `lit_record_can(id, mode)` for insert policies and history, or (B) trim the oracle. Decide after step 10 timings.
- Existing data: every record with `ownerId` set (staging/prod Franklin DB, itcrm imports) becomes visible to everyone who could read it otherwise once the migration runs. Confirm before the migration is applied to any non-local database (queue steps apply it locally only).
- Should the record form/page show `ownerId` as an editable person field, or keep it stored and imported only (no UI)? Default in the queue: keep it stored and shown read-only where it is shown today; no hand-off action.

## Owner-only actions

- Applying the new migration to staging/prod, deploys, any cloud resource: owner. Runs never push or touch Neon.

## Why, and the rules

- The tickets' acceptance criteria are the spec (`backlog/tasks/lit-26 ...`, `lit-27`, `lit-30`, `lit-31`, `lit-32`, `lit-33`, `lit-35`), as refined by "Owner decisions" here. Where a ticket's text contradicts this file (e.g. "custom-field storage", "Status 10 -> template"), this file wins; write the deviation into the ticket's notes.
- Branch: all steps commit on `main`. Create no branches and touch no other branch or repo (`../lit-crm-seeds` is read-only here: it must still load).
- Local only: no push, no deploy, no production or Neon database, never read or print env files.
- Real itcrm data is never read: not `~/projects/itcrm/data/database.sqlite`, not `~/conductor/archive-itcrm/`. Test only with the itcrm dev fixture `~/projects/itcrm/docker/seed.sql` / `schema.sql` (or a SQLite file built from them in the scratch dir) and synthetic data. `~/projects/itcrm/faili/config/core.php` is never opened.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md). New dependencies: check current docs (Context7) before using them.
- Schema changes follow the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for each new `lit_record` column, the history trigger and `lit_record_history` door, `scripts/rls-oracle.ts`, and the seeds extension (`../lit-crm-seeds`, Franklin/Jefferson) still loading. `prisma/seed.ts` must keep calling `lit_seed_system_types()` after its wipe.
- Writes stay inside the scoped `prisma` client (`src/lib/prisma.ts`), which forbids interactive `$transaction(async tx => ...)`: atomicity comes from one Prisma operation (nested writes) or `$transaction([...])`. Keep the version guard (`expectedVersion`) and soft-delete behaviour. Only the LIT-35 importer (an owner-connection CLI, like `prisma/seed.ts`) runs outside it.
- Amounts (`sum`, `hours`, `total`) are read only through `lit_record_amount`; never copy them into a text column, an export cell a masked reader gets, or anywhere else a masked reader could see them.
- Browser dialogs (`confirm()`) are never used; confirms are in the page.

## Order

Research and inventory: `.workflow/scratch/handoff-batonify-owner-revert.md` (original brief), `.workflow/scratch/owner-revert-inventory.md` (written by step 1). Archived ledgers: `.workflow/LEDGER-*-archive.md`. Previous queue (steps 1-23, LIT-27/26/30/31/33/32/35) is done; see `BATON.log.md`.

Each step: TDD where behavior changes, commit after green. Database tests only on the throwaway 5441 container (rules above), `TEST_DATABASE_URL` set for server vitest, staging/prod untouched. A step ends with its log line and a commit; strike nothing in this file (the log tracks progress).

1. Inventory and plan: grep `ownerId`, `owner_only`, `owned_by_others`, `hand_off`, `handOff`, `owner` over `src`, `prisma/migrations`, `scripts`, `e2e`, `backlog`, README. Write `.workflow/scratch/owner-revert-inventory.md`: per hit, REMOVE rule / KEEP as plain field / REWRITE test; the migration chain that last defines each function and policy (`20261209130000_record_owner_rls`, `20261209140000_redact_owned_record`, `20261210090000_file_type_rls`, `20261210150000_file_history`); the pre-LIT-25 definitions to restore (git show 6f103f7^, 5647c85^). Also inventory the file-permission change: every place a parent rule is used for files (`lit_record_ids` file arms, `lit_record_unreadable_files`, `file_readable` policies, amounts view, mention/link policies, `file_history`), `repos/files*`, endpoints, `RecordFiles`/`ProjectFiles`, oracle file modelling and file `--mutate` doors, e2e that expect 404 via the parent rule; confirm which functions and policies can be dropped and which invariants (hidden admin-only, gateway never sees files, no file on file, no type change into/out of file, cascade delete) need their own triggers or checks. No code changes. Commit nothing but the log (scratch is untracked).
2. Migration part 1 (tables and sets): one new migration dropping the `owner_only` restrictive policies (project_record, record_mention, history, links, amounts), `lit_record_owned_by_others()`, the owner arm and exclusion in `lit_record_ids`, and the gateway owner exclusion, leaving the file rules as they are (step 3 changes them). Rewrite `records.owner.rls.test.ts` into a test that an `ownerId` value changes nothing about visibility; update server RLS tests that assert owner-only. Apply to the 5441 container, run the touched server tests.
3. Migration part 2 (files get their own permissions): a new migration that removes the parent-follows-parent arms for `file` records from `lit_record_ids`, drops `lit_record_unreadable_files` and the `file_readable` restrictive policies if step 1 confirmed it, so the normal policies and arms (admin, creator/assignee, grants, project links) apply to the file itself; keeps hidden-admin-only, gateway never sees a file, and the no-file-on-file, no-type-change and cascade-delete invariants; amounts follow the normal rules. Rewrite `files.rls.test.ts` (creator, assignee, grant, project-linked reader see a file; a parent-only reader does not; hidden file admin-only; unlinked file only its creator/admin). Apply to the 5441 container, run the touched server tests.
4. Migration part 3 (functions): in a second new migration drop `lit_record_hand_off`, restore `lit_history_redact` to plain admin, remove owner clauses from the amounts view, history function and file-history function (`20261210150000_file_history`), keep `ownerId` column and its `GRANT SELECT`. Server tests for redact (admin without ownership can redact), history and amounts; run all `src/lib/server` RLS tests.
5. Oracle part 1: remove `ownerStep` from `scripts/rls-oracle.ts` and its flags/help; remove the `activeOnly` `!r.ownerId` filter in `probeUser`; keep generated and Franklin runs working. Run `bun run` oracle with 5 generated seeds, 0 mismatches.
6. Oracle part 2: remove owner modelling in `buildOracle`, the history owner scenarios and the owner-tied `--mutate` doors (e.g. `ownerId replay`, the `r."ownerId" IS NOT NULL AND ... lit_current_user_id()` mutation); every remaining door must still be killed by a mutation. README "Test it: the exact oracle" section updated. Run 10 generated seeds with `--mutate` smoke, 0 mismatches.
7. Oracle part 3 (files): in `scripts/rls-oracle.ts` model files with their own permissions in `buildOracle` (admin, creator/assignee, grants, project links; no parent arm; hidden admin-only; gateway none) and replace the parent-follows `--mutate` doors with creator/assignee/grant/project-link doors, each killed by its mutation; README door list. Run 10 generated seeds with `--mutate` smoke, 0 mismatches.
8. App server: remove `src/lib/records/handOff.ts`, the hand-off action and checks in `routes/(app)/record/+page.server.ts`, `data/+page.server.ts`, `data/[id]/+page.server.ts`, the owner-visibility branches in `repos/records.ts`, `records.bulk.ts` (the duplicate note "ownerId is not copied" stays only if still sensible), `history.ts`, `templates.ts`, reminders, saved filters, export and select; `ownerId` stays in `schema.prisma`, `fields/registry.ts` and render props as a plain value. Rewrite or delete `handOff.server.test.ts` and the owner assertions in the unit/server tests listed in the inventory. Run unit and the touched server tests. Files: `repos/files*` and the upload/download/thumbnail/zip endpoints rely on the normal record visibility of the file (a parent-only reader gets 404); creating a file requires write on the parent (or the project) but its later access is its own; server tests under runAs.
9. UI and e2e: remove the hand-off control and owner-only wording from components and `messages/*.json` (both locales, unused keys deleted), update `RecordCard.svelte.test.ts`, delete or rewrite `e2e/record-owner.e2e.ts` and the owner bits of `attachments`, `images`, `project-files` e2e. svelte-autofixer on each changed component. Run client project and the touched e2e specs. Also `RecordFiles`/`ProjectFiles` show only files the viewer can read; `attachments`, `images` and `project-files` e2e: bob gets 404 for a file via the parent rule no longer holds, assert the new rule (project-linked reader sees it, parent-only reader does not).
10. Import: `IDPerson` -> `ownerId` stays as a plain value in `scripts/import-itcrm/` (`mapping.ts`, `importEntities.ts`, `plan.ts`); drop the dry-run's owner-only counts and the report lines, keep the history `ownerId` replay as an ordinary field change (inventory decides); update `mapping.test.ts`, `history.test.ts`, `itcrm.import.test.ts`, `itcrm.history.test.ts`, `e2e/import-itcrm.e2e.ts` (the "IDPerson owner rule" check becomes: the record is visible to everyone who may read it, `ownerId` holds the person).
11. Docs and tickets (also the file-permission decision: README file section; decision-2 covers both reversals): new `backlog/decisions/decision-2` superseding decision-1 (backlog CLI), README (owner rule, oracle doors, hand-off, import mapping), notes via `backlog task edit --append-notes` on LIT-25, LIT-31, LIT-32 and LIT-35 stating the reversal; remove the owner rule from this file's old text if any is left.
12. Fresh-eyes verification: files follow their own permissions (no parent arm left in `lit_record_ids`, no `lit_record_unreadable_files`); grep shows no access meaning for `ownerId` left; `bun run check`, lint, unit, client, full server project, oracle generated 25 seeds, then ONE Franklin oracle seed; record the per-phase timings (mention/link inserts, history, amounts view, total) in the log and compare with the 27 min baseline; full e2e in two halves (not alongside the oracle). Set `Status: done` in `BATON.log.md` with a "Next step" that says only the open owner decisions remain (A/B, data, UI).

