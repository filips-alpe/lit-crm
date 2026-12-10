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

- REVERT of the LIT-25 owner decision (`backlog/decisions/decision-1`), owner's words: "ownerId does not mean any kind of ownership, it's just a field." `lit_record."ownerId"` stays as a plain data column with its data, including the itcrm `IDPerson` -> `ownerId` import mapping as a plain value. Remove EVERY rule that gives it access meaning: `owner_only` policies, the owner arm and "drop owned record from every other arm" in `lit_record_ids`, `lit_record_owned_by_others()`, `lit_record_hand_off` and the hand-off UI/action, admin `lit_history_redact` only as owner (back to plain admin), the "admin shortcut cannot reach a file of someone else's owned record" parts of the file-type RLS, the dry run's owner-only counts, tests and oracle modelling of owner visibility. Never edit an applied migration; add a new one. File rules (a parented file follows its parent) stay intact.
- Why: Franklin oracle seed took 27 min, 0 mismatches; 621 s in 1 910 single-row mention/link inserts (0.27-0.36 s each, RLS WITH CHECK builds whole id sets through SECURITY DEFINER set functions), `ownerStep` 11.8 min, history phase 7.5 min (`lit_record_history` 1.2 s/call), amounts view 3.1 s/call. The owner says 30 min is unacceptable. This revert removes the owner sets and `ownerStep`; the rest is the open decision below.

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

1. Inventory and plan: grep `ownerId`, `owner_only`, `owned_by_others`, `hand_off`, `handOff`, `owner` over `src`, `prisma/migrations`, `scripts`, `e2e`, `backlog`, README. Write `.workflow/scratch/owner-revert-inventory.md`: per hit, REMOVE rule / KEEP as plain field / REWRITE test; the migration chain that last defines each function and policy (`20261209130000_record_owner_rls`, `20261209140000_redact_owned_record`, `20261210090000_file_type_rls`, `20261210150000_file_history`); the pre-LIT-25 definitions to restore (git show 6f103f7^, 5647c85^). No code changes. Commit nothing but the log (scratch is untracked).
2. Migration part 1 (tables and sets): one new migration dropping the `owner_only` restrictive policies (project_record, record_mention, history, links, amounts), `lit_record_owned_by_others()`, the owner arm and exclusion in `lit_record_ids`, and the gateway owner exclusion, keeping the file rules from `20261210090000_file_type_rls`. Rewrite `records.owner.rls.test.ts` into a test that an `ownerId` value changes nothing about visibility; update server RLS tests that assert owner-only. Apply to the 5441 container, run the touched server tests.
3. Migration part 2 (functions): in a second new migration drop `lit_record_hand_off`, restore `lit_history_redact` to plain admin, remove owner clauses from the amounts view, history function and file-history function (`20261210150000_file_history`), keep `ownerId` column and its `GRANT SELECT`. Server tests for redact (admin without ownership can redact), history and amounts; run all `src/lib/server` RLS tests.
4. Oracle part 1: remove `ownerStep` from `scripts/rls-oracle.ts` and its flags/help; remove the `activeOnly` `!r.ownerId` filter in `probeUser`; keep generated and Franklin runs working. Run `bun run` oracle with 5 generated seeds, 0 mismatches.
5. Oracle part 2: remove owner modelling in `buildOracle`, the history owner scenarios and the owner-tied `--mutate` doors (e.g. `ownerId replay`, the `r."ownerId" IS NOT NULL AND ... lit_current_user_id()` mutation); every remaining door must still be killed by a mutation. README "Test it: the exact oracle" section updated. Run 10 generated seeds with `--mutate` smoke, 0 mismatches.
6. App server: remove `src/lib/records/handOff.ts`, the hand-off action and checks in `routes/(app)/record/+page.server.ts`, `data/+page.server.ts`, `data/[id]/+page.server.ts`, the owner-visibility branches in `repos/records.ts`, `records.bulk.ts` (the duplicate note "ownerId is not copied" stays only if still sensible), `history.ts`, `templates.ts`, reminders, saved filters, export and select; `ownerId` stays in `schema.prisma`, `fields/registry.ts` and render props as a plain value. Rewrite or delete `handOff.server.test.ts` and the owner assertions in the unit/server tests listed in the inventory. Run unit and the touched server tests.
7. UI and e2e: remove the hand-off control and owner-only wording from components and `messages/*.json` (both locales, unused keys deleted), update `RecordCard.svelte.test.ts`, delete or rewrite `e2e/record-owner.e2e.ts` and the owner bits of `attachments`, `images`, `project-files` e2e. svelte-autofixer on each changed component. Run client project and the touched e2e specs.
8. Import: `IDPerson` -> `ownerId` stays as a plain value in `scripts/import-itcrm/` (`mapping.ts`, `importEntities.ts`, `plan.ts`); drop the dry-run's owner-only counts and the report lines, keep the history `ownerId` replay as an ordinary field change (inventory decides); update `mapping.test.ts`, `history.test.ts`, `itcrm.import.test.ts`, `itcrm.history.test.ts`, `e2e/import-itcrm.e2e.ts` (the "IDPerson owner rule" check becomes: the record is visible to everyone who may read it, `ownerId` holds the person).
9. Docs and tickets: new `backlog/decisions/decision-2` superseding decision-1 (backlog CLI), README (owner rule, oracle doors, hand-off, import mapping), notes via `backlog task edit --append-notes` on LIT-25, LIT-31, LIT-32 and LIT-35 stating the reversal; remove the owner rule from this file's old text if any is left.
10. Fresh-eyes verification: grep shows no access meaning for `ownerId` left; `bun run check`, lint, unit, client, full server project, oracle generated 25 seeds, then ONE Franklin oracle seed; record the per-phase timings (mention/link inserts, history, amounts view, total) in the log and compare with the 27 min baseline; full e2e in two halves (not alongside the oracle). Set `Status: done` in `BATON.log.md` with a "Next step" that says only the open owner decisions remain (A/B, data, UI).
