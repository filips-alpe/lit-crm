# BATON: LIT-27 export, LIT-26 bulk, LIT-30 calendar, LIT-31/33/32 files, then the LIT-35 itcrm import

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
- LIT-35 `IDPerson` maps to `ownerId` (owner confirmed, despite decision-1's warning: those records become visible to that person alone). The dry run reports how many records become owner-only, per person.
- LIT-35 text-field mapping (fixed): TextOrder -> `title`, TextType -> `description`, PlaceTaken -> `from`, PlaceDone -> `to`, Note -> `note`, BookNote -> `text`, PriceNote -> `footNote`, IDDoc -> `unit`. The generated itcrm layout labels each column with its itcrm name. A value that cannot be stored is an anomaly in the dry run, never dropped silently.
- LIT-35 status mapping (owner confirmed after run 7): for Data, Types, Orders and Filters, itcrm Status 1 -> ACTIVE, Status 0 and -1 -> INACTIVE. Status 0 rows (hidden in itcrm, e.g. fixture Data #16–18) are imported as INACTIVE, not skipped. Data Status 10 stays a `record-template` record as described above.
- Unchanged: develop on `main`; the LIT-25 owner rule applies everywhere with no special case; the URL is the list's source of truth; the record-template and saved-filter representations stay as the README describes.

## Why, and the rules

- The tickets' acceptance criteria are the spec (`backlog/tasks/lit-26 ...`, `lit-27`, `lit-30`, `lit-31`, `lit-32`, `lit-33`, `lit-35`), as refined by "Owner decisions" and "Design" here. Where a ticket's text contradicts this file (e.g. "custom-field storage", "Status 10 -> template"), this file wins; write the deviation into the ticket's notes.
- Branch: all steps commit on `main`. Create no branches and touch no other branch or repo (`../lit-crm-seeds` is read-only here: it must still load).
- Local only: no push, no deploy, no production or Neon database, never read or print env files.
- Real itcrm data is never read: not `~/projects/itcrm/data/database.sqlite`, not `~/conductor/archive-itcrm/`. Test only with the itcrm dev fixture `~/projects/itcrm/docker/seed.sql` / `schema.sql` (or a SQLite file built from them in the scratch dir) and synthetic data. `~/projects/itcrm/faili/config/core.php` is never opened.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md). New dependencies: check current docs (Context7) before using them.
- Schema changes follow the README rules: `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway` for each new `lit_record` column, the history trigger and `lit_record_history` door, `scripts/rls-oracle.ts`, and the seeds extension (`../lit-crm-seeds`, Franklin/Jefferson) still loading. `prisma/seed.ts` must keep calling `lit_seed_system_types()` after its wipe.
- Writes stay inside the scoped `prisma` client (`src/lib/prisma.ts`), which forbids interactive `$transaction(async tx => ...)`: atomicity comes from one Prisma operation (nested writes) or `$transaction([...])`. Keep the version guard (`expectedVersion`), soft-delete behaviour and the LIT-25 hand-off path. Only the LIT-35 importer (an owner-connection CLI, like `prisma/seed.ts`) runs outside it.
- Amounts (`sum`, `hours`, `total`) are read only through `lit_record_amount`; never copy them into a text column, an export cell a masked reader gets, or anywhere else a masked reader could see them.
- Browser dialogs (`confirm()`) are never used; confirms are in the page.

## Design (decided)

LIT-27 export:

- One shared server module streams the records of a parsed `/data` query (same `parseRecordListQuery` + shared WHERE builder + list order) in keyset pages of 500 through the scoped client; LIT-17 can reuse it later. Amounts come through the amount door; masked -> empty cell, and the file carries a note row/column header saying amounts were withheld.
- Endpoint `/data/export?<list params>&format=csv|xlsx`. CSV: UTF-8 with BOM, delimiter `;` for the `lv` locale and `,` for `en` (documented); list values joined with ` | `. XLSX: `exceljs` streaming `WorkbookWriter`. ISO dates, plain numbers. Cap 20 000 rows: above it, refuse before streaming with a clear message (documented in README).
- Columns per AC #2 (single type -> its layout labels in layout order; mixed -> common columns + type code, creator, assignee, projects, createdAt).

LIT-26 bulk:

- Selection lives client-side (a set of ids, or "all matching" = the current URL query). "Select all N matching" resolves server-side, capped at 1 000 (cap shown). Selection survives infinite scroll; it clears when the query changes.
- The bulk bar is a `bulk` placement of `RecordAction` (`src/lib/extensions/types.ts`); built-in actions register through the same mechanism.
- One server action per bulk operation applies the change record by record through the normal repo functions (RLS, version guard, history per record), each record atomically, and returns `{ ok: id[], failed: { id, reason: 'forbidden'|'validation'|'conflict'|'not_found' }[] }`, shown in the page.
- Field edit: set/prepend/append/replace on one text-kind field from a single type's layout (disabled for mixed types), validated by the field schema. Add/remove project via the existing link rules. Deactivate/restore via the LIT-23 repo functions. Duplicate copies layout fields and project links (amounts copied only when the reader may see them) into new records created by the current user; ownerId is not copied; no history carried.

LIT-30 calendar:

- FullCalendar v6 (`@fullcalendar/core`, `daygrid`, `timegrid`, `interaction`; MIT packages only) behind one `Calendar.svelte` wrapper; Monday start; en/lv. Last view and date in `localStorage` keyed by user id (no schema).
- `/calendar/events?start&end&assignee` returns schedulable, ACTIVE, non-system records the viewer can read, windowed by range, with `editable` = viewer can write. Colour: first linked project's colour, else type colour. Title from the type's title field.
- Drag/resize posts to an action that saves `start`/`end`/`allDay` through the normal repo save with the LIT-28 rules module and the version guard; a refusal rolls the event back with an in-page message. Event click opens the existing record modal; empty-slot click opens a new record of a schedulable type with `start` prefilled.
- Assignee switcher lists assignees with scheduled records (reuse the reminders strip query), default the signed-in user. Nav item added.

LIT-31 attachments (files are records):

- `lit_seed_system_types()` gains a system `file` type (by migration). A file record: `recordId` = the parent record (LIT-31/33) or null with one project link (LIT-32); `title` = sanitised original filename; `unit` = mime type; `references` holds `storage:<key>`; `text` = JSON metadata `{ size, width?, height?, thumbKey?, primary?, annotations? }`. Storage keys are random (uuid), never user-supplied.
- Visibility: a `file` record with a parent is readable/writable exactly when its parent is (including the owner rule and grants), enforced in RLS on `lit_record` and proven by `scripts/rls-oracle.ts`; the gateway gets nothing. A project file follows the project's visibility and the right to use the project. Download, thumbnail and upload endpoints authorise per request through the scoped client; a hidden or unreadable parent is a 404.
- A `file` field kind in the registry/builder/layout schema means "this layout shows an attachments area" (it stores nothing on the parent row); adding/removing a file is a create/deactivate of a file record, and the parent's history shows it (a history entry on the parent, through the existing capture or a documented door). Purging a parent purges its file records and their blobs; deactivating a parent hides its files.
- Storage interface `put/get/delete/headUrl` with `local` (dir from env, default `.data/files`, gitignored) and `s3` backends, chosen by `FILE_STORAGE`; documented in README and `.env.example` (no real values). Limits: 20 MB per file, 10 files per upload, an allow-list of mime types (images, pdf, office, text, zip); never served inline for SVG/HTML; `Content-Disposition` + `nosniff`. Thumbnails with `sharp` for images. A failed upload deletes any blob it wrote.

LIT-33 images: one file record per parent may be `primary` (shown as a thumbnail in the list rows, cards and table view); annotations (rectangles with a label, author, time) live in the image file record's `text` metadata and are edited in an in-page tagger; writes need WRITE on the parent.

LIT-32 project files: a Files tab on the project page lists file records linked to the project (and, read-only, files of its records); upload, rename (title), trash (deactivate) and restore, thumbnails, and a zip download streamed of the readable selection (cap documented).

LIT-35 import:

- `scripts/import-itcrm/` (CLI `bun run import:itcrm`), owner connection, `--db` required and refused if it is not a local host or equals `DATABASE_URL` without `--i-mean-it`; readers behind one interface: SQLite (`bun:sqlite`) and a `mysqldump` text parser (live MariaDB optional; skip it if it needs a new heavy dependency and note it).
- Mapping per the ticket as amended here: IDPerson -> `ownerId`; text fields per "Owner decisions"; Data Status 10 -> a `record-template` record (README representation: snapshot JSON in `text`, target type = the imported type); itcrm integer ids kept in `references` as `itcrm:<Table>:<id>`; idempotent on natural keys and those references; per-table `$transaction([...])` batches.
- History import disables the capture trigger for the import transaction only, re-enables it and asserts so; PHP `unserialize` reader in TS with unit tests.
- `--files <dir>` imports `rindubildes/<id>.jpg` (primary image) and order folders as file records via the storage interface.
- Fixture e2e on the itcrm dev fixture only.

## Order

1. LIT-27 core: the shared streaming record source (query parse, WHERE, order, keyset pages, amount door) and the column builder (single-type layout vs mixed); CSV writer (BOM, locale delimiter, ISO dates, list join). Unit tests for columns/CSV; server tests under runAs (hidden records absent, masked amounts empty, owner rule).
2. LIT-27 endpoint + UI: `/data/export` for CSV and XLSX (`exceljs` streaming), cap check before streaming, Export menu on `/data` keeping the current URL params, en/lv; README section; route tests.
3. LIT-27 e2e `e2e/export.e2e.ts`: download CSV and XLSX of a filtered list and check rows/columns; a restricted user's export equals their list and has empty masked amounts; tick verified ACs, set Done if all pass.
4. LIT-26 selection: row checkboxes on list, cards and table view, the selection bar as a `bulk` `RecordAction` placement, selection kept across infinite scroll and cleared on query change, server-resolved "select all N matching" (cap 1 000 shown); component tests and a route test for the resolver.
5. LIT-26 repo: bulk field edit (set/prepend/append/replace, schema-validated, single type), add/remove project, deactivate/restore, duplicate (single and bulk) with the `{ ok, failed }` result; server tests under runAs for a restricted user (forbidden skipped, validation reported, per-record atomicity, each change in its record's history, duplicate has fresh createdAt and no history, ownerId not copied, masked amounts not copied).
6. LIT-26 UI: the built-in bulk actions in the bar with their forms and the in-page result list; single-record Duplicate on the record page; en/lv; component tests.
7. LIT-26 e2e `e2e/bulk.e2e.ts`: select rows, select all matching, bulk field edit with one forbidden record reported, add to project, duplicate; tick verified ACs, set Done if all pass.
8. LIT-30 server: `/calendar/events` (range window, assignee, readable only, `editable` flag, colour, title) and the reschedule action (LIT-28 rules, version guard, history); server tests under runAs (unreadable absent, non-writable not editable, refused write).
9. LIT-30 UI: `/calendar` route and nav item, `Calendar.svelte` (month/week/day, Monday start, en/lv, today/prev/next, remembered view/date), assignee switcher, event click -> record modal, empty-slot -> new record with `start`, drag/resize with rollback message; component tests.
10. LIT-30 e2e `e2e/calendar.e2e.ts`: day and week views, drag an event (start saved, history entry), a forbidden record is not draggable; tick verified ACs, set Done if all pass.
11. LIT-31 storage: the storage interface, `local` and `s3` backends, env selection, key generation, limits and mime allow-list, filename sanitising; README and `.env.example`; unit tests (local on a temp dir, s3 with a mocked client).
12. LIT-31 model and RLS: migration adding the system `file` type and the RLS that makes a parented file record follow its parent (owner rule, grants, gateway none) and a project file follow its project; repo for create/list/deactivate/purge of file records with blob cleanup; rls-oracle covers a record with files; seeds extension still loads; server tests under runAs. This is the security-critical step: re-read the Design and the README RLS section before writing SQL.
13. LIT-31 endpoints: multi-file upload (limits, orphan cleanup), download and thumbnail endpoints (per-request authorisation, safe headers, 404 for unreadable), parent history entry on add/remove, purge removes blobs; the `file` field kind in registry/builder/layout schema; route tests.
14. LIT-31 UI + e2e: the attachments area on the record page/modal and form for layouts with a `file` field, en/lv, component tests; `e2e/attachments.e2e.ts` (upload several, download, a restricted user gets 404); tick verified ACs, set Done if all pass.
15. LIT-33: primary image (set/unset, thumbnail in rows, cards, table view) and the annotation tagger in the page; server tests (WRITE needed, unreadable 404), component tests, `e2e/images.e2e.ts`; tick verified ACs, set Done if all pass.
16. LIT-32 model + endpoints: project file records (upload, rename, trash/restore, list incl. read-only record files), streamed zip download with a cap; server tests under runAs (project visibility, right to use the project).
17. LIT-32 UI + e2e: Files tab on the project page, thumbnails, rename/trash/restore in the page, zip download; en/lv; component tests; `e2e/project-files.e2e.ts`; tick verified ACs, set Done if all pass.
18. LIT-35 readers + dry run: reader interface, SQLite and mysqldump readers, the CLI skeleton with safe-target checks, `--dry-run` counts and anomalies (dangling ids, case-duplicate logins, empty required, bad dates, unmapped statuses, owner-only count per person, values that cannot be stored); unit tests on a fixture SQLite built from `~/projects/itcrm/docker/schema.sql` + `seed.sql` in the scratch dir.
19. LIT-35 entities: users (`--admin`, status mapping, lower-case usernames), types with the generated itcrm layout, projects, records (mapping, ownerId, templates, alternate ids), saved filters with remapped ids; idempotent second run (0 created), per-table rollback; server tests on the 5441 container.
20. LIT-35 history: PHP unserialize reader (unit tests), Changes and data_auditing -> history with original timestamps and actors, trigger disabled only inside the import transaction and asserted re-enabled; the history panel renders imported entries (route or component test).
21. LIT-35 files + report: `--files <dir>` (primary images, order folders) through the storage interface on a synthetic dir; the post-run verification report (counts by status, sums per type within rounding); README mapping section and ticket notes for every deviation.
22. LIT-35 e2e `e2e/import-itcrm.e2e.ts`: import the dev fixture, then the list, a record, a project and the calendar show it; tick verified ACs, set Done if all pass.
23. Fresh-eyes review of all of the above against "Design" and "Owner decisions": fix or record gaps on the tickets; run check, lint, unit, client and full server projects, rls-oracle, the seeds extension load and the full e2e suite; then set `Status: done` in the log.
