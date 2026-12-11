---
id: LIT-35
title: 'itcrm data import: MariaDB/SQLite itcrm database to typed records'
status: Done
assignee: []
created_date: '2026-11-20 15:53'
updated_date: '2026-12-11 07:24'
labels:
  - itcrm
  - import
  - migration
milestone: m-2
dependencies:
  - LIT-20
  - LIT-21
  - LIT-23
  - LIT-24
  - LIT-25
  - LIT-28
  - LIT-29
  - LIT-31
  - LIT-33
references:
  - ~/projects/itcrm/docker/schema.sql
  - ~/projects/itcrm/doc/data_auditing_trigger.sql
  - ~/projects/itcrm/docker/seed.sql
  - prisma/seed.ts
  - scripts/rls-oracle.ts
  - ~/conductor/archive-itcrm/data-database.sqlite
priority: high
type: feature
ordinal: 31000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
One-shot (re-runnable) importer that loads an itcrm database into lit-crm. Ordered last on purpose: it targets the shapes the capability tickets create (custom fields and person relation LIT-25, projects LIT-20, saved filters LIT-21, soft-deleted records LIT-23, users with phone LIT-24, reminders LIT-28, templates LIT-29, attachments LIT-31 and annotations LIT-33). If the file/annotation tickets lag, split the file step into its own follow-up and ship the rest.

Source: the current itcrm runtime is **SQLite** (`data/database.sqlite`, commit "Migrate from PostgreSQL to SQLite"), but the README and `doc/data_auditing_trigger.sql` still describe MariaDB and production data may still live there. Read an SQLite file directly and a MariaDB `mysqldump` (or a live MariaDB connection) through the same reader interface.

Run as the owner connection (`prismaOwner`, like prisma/seed.ts and the seeds loader) outside the app; never commit real data (the archived `~/conductor/archive-itcrm/data-database.sqlite` is a candidate source copy: treat it as real data); require `--db` explicitly, never defaulting to DATABASE_URL.

Mapping (verify against the final schema from the capability tickets):
- Users -> User: Login -> username (lower-case; duplicates that differ only by case are reported, not merged), Name, Color, Phone; Status 1 and 99 -> ACTIVE, 0 and -1 -> INACTIVE; itcrm has no roles, so `--admin <login>` (required) sets isAdmin and the run fails if no admin would exist.
- Types -> Type: Code, Description, Status; each type gets the same generated layout containing the itcrm record fields (IDDoc, TextOrder, TextType, PlaceTaken, PlaceDone, Note, BookNote, PriceNote, Sum, Hours, TotalPrice, Date, person, reminder range, project required), so the imported data looks like itcrm until the owner reshapes types.
- Orders -> Project: Code, Description, Color, Status, IDUser -> creator.
- Data -> Record: IDType, IDOrder -> project link, IDUser -> creator, RemindTo -> assignee, IDPerson -> person, text fields -> custom fields, Sum/Hours/TotalPrice -> sum/hours/total (rounded to 2 dp), Date -> date, AddDate -> createdAt, RemindDate/RemindDateEnd -> start/end, allDay, Status 1 -> ACTIVE, -1 -> INACTIVE, 10 -> template. Sentinel dates `0000-00-00` and `2000-00-00` -> null; local times are Europe/Riga -> UTC.
- Changes (PHP `serialize()` diff map) and `data_auditing` (OLD-row copies) -> `lit_history` rows with their original timestamps and actors (a small PHP-unserialize reader in TS; the actor is the "id login" string). History is trigger-written, so the importer inserts as owner with the capture trigger disabled for the import transaction, and must be idempotent.
- Filters -> records of the `saved-filter` type: the comma-separated id lists are remapped to the new ids, period preset ids to the new presets, `Search` kept.
- photo_tagger -> annotations inside the `file` field value; files under `filelist.root` (`rindubildes/<id>.jpg`, order folders named by order code) -> `file` field values via the storage interface, behind a `--files <dir>` flag.
- Dead tables (noma, nomasauto, parameters, audit, telegram_users, fileindex, session_storage, thumbcache) and the dead Data columns (Hidden, AdminEdit, Noma, Color) are skipped and said so in the report.

Identity: itcrm integer ids are kept as alternate ids on records (`references`, migration record_alternate_ids, e.g. `itcrm:Data:123`); users, types and projects are matched on their unique natural keys (username, code), so a second run updates instead of duplicating.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 `bun run import:itcrm <sqlite file | mysqldump | mariadb url> --db <url> [--files <dir>] [--admin <login>] [--dry-run]` exists, is documented in README, and refuses unsafe targets
- [x] #2 --dry-run prints per-table counts (read, would create, would update, skipped) and every anomaly: dangling ids, duplicate logins by case, empty required fields, unparsable dates, unmapped statuses; it writes nothing
- [x] #3 A real run is idempotent (second run creates 0 rows) and transactional per table; a failure rolls back that table and leaves earlier ones intact
- [x] #4 Verification report after a run: row counts equal the source (by status), and sum(Sum), sum(Hours), sum(TotalPrice) per type equal the source within rounding
- [x] #5 History import preserves original timestamps and actors, including soft-delete/restore entries from the serialized Changes map; the history panel renders them; the capture trigger is re-enabled afterwards (asserted)
- [x] #6 The itcrm dev fixture (docker/seed.sql: 6 users, 8 orders, 8 types, 18 records) is imported in a Playwright e2e and the list, a record, a project and the calendar show it
- [x] #7 No secret or real personal data is read from or written to the repo; `faili/config/core.php` credentials are never used or logged
- [x] #8 The mapping table above is kept in docs (README section) and any deviation from it is written into the ticket notes
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Overlap: the unmerged branch origin/extension-contributions (backlog/tasks there, ids collide with main's LIT-7..LIT-16) holds one-paragraph itcrm-as-extension tickets; its LIT-9 (SQLite/MariaDB importer; it plans a script rather than core code and idempotent row-count reporting, both kept here) and LIT-7 (itcrm to lit-crm mapping doc: the mapping lives in this ticket's description and the gap analysis) covers the same ground. If that branch is revived, renumber its tickets and fold them into this one. This ticket takes the 'type capability' route (core capability, no itcrm-specific extension).

LIT-25 (2026-12-09): `lit_record.ownerId` makes a record visible to its owner alone (no admin, creator, assignee, grantee or gateway access; history and project links hidden too). Mapping IDPerson to `ownerId` would therefore hide every imported record that has a person from everyone but that person. Do not map IDPerson to `ownerId` unless the owner confirms that mapping; otherwise keep it as a person field (the `person` mapping above).
Step 18 (2026-12-10, readers + dry run, `scripts/import-itcrm/`): deviations and choices. SQLite is read with `node:sqlite` (works under Bun and Node, so vitest can test it), not `bun:sqlite`. A live MariaDB URL is refused (no new driver); use a mysqldump, read by a small parser (`dumpReader.ts`). `--i-mean-it` overrides both target refusals (non-local host, same database as DATABASE_URL). A real run refuses until steps 19-21 land. Status mapping assumed for Types/Orders/Filters: 1 -> ACTIVE, 0 and -1 -> INACTIVE (itcrm lists only Status 1). Data Status 0 (3 rows in the dev fixture) has no mapping: the dry run reports it and skips those rows pending an owner decision. Case-duplicate logins: the lowest ID keeps the username, the others are reported and skipped (not merged). `NoteText` (a Data column the mapping does not name) is reported as a value that cannot be stored when non-empty. itcrm's `Error` table is skipped as an error log.

Step 19 (2026-12-10, entity import, `scripts/import-itcrm/importEntities.ts`): deviations and choices. Data Status 0 maps to INACTIVE (owner decision; 1 ACTIVE, 0 and -1 INACTIVE for Data, Types, Orders, Filters). The LastMonth filter preset is approximated with the 'month' preset. An IDPerson filter is dropped and reported as an `unstorable-value` anomaly; a filter with several IDOperator values drops them and reports it. Saved filters are owned by the `--admin` user. The type layout is generated on new types only and never overwritten on a re-run. A re-run overwrites record fields. Template records (Data Status 10) are not linked to a project (the projectIds live in the snapshot). Verified on a throwaway postgres:17: server tests for the import, and two CLI runs on the dev fixture (first created Users 6, Orders 8, Data 18, Filters 4 plus 9 types; second created nothing).

Step 20 (2026-12-10, history import, `scripts/import-itcrm/history.ts`, `importHistory.ts`, `php.ts`): deviations and choices. No INSERT (creation) history row is written for a record or project: itcrm has only AddDate for creation. `data_auditing` snapshots are paired with `Changes` entries walking from the newest end by equal field sets; unpaired snapshots are skipped and counted ("no time/actor"). `&rarr;` is split on the first arrow. `data.itcrmHistory` markers make re-runs idempotent. `ownerId` is replayed from newest to oldest starting at the record's current owner; an unknown IDPerson login skips that record's history and is reported as `bad-history`. Unknown fields are dropped and counted. Templates and not-imported records have no history. The three capture triggers are disabled inside the history transaction as designed, although the importer writes only `lit_history` (the triggers never fire for it), and `pg_trigger` is asserted to show all three enabled afterwards, also after a failure. The actor is null when the user was not imported. Both the itcrm shape (`Field: "old &rarr; new<br/>"` with `User`) and the dev fixture shape (`Field: { old, new }` without `User`) are read. Verification of the history panel is by server tests of `listRecordHistory` and `listProjectHistory` under `runAs` (no component or e2e test; e2e is step 22).
Step 21 (2026-12-10, files and verification, `scripts/import-itcrm/files.ts`, `importFiles.ts`, `verify.ts`): deviations and choices. `--files` reads `rindubildes/<DataID>.jpg` (primary image, `photo_tagger` rows as annotations; itcrm's 800x600 pixel box converted to fractions, clipped) and `<order code>/...` (project files; files at any depth lose their subfolder path). Annotations have no author (photo_tagger has none); file `createdAt` is the file mtime and the creator is empty. Templates get no files. Owner-connection writes leave no "file added" entry in the parent's history. Files the app refuses (type, empty, over 20 MB) are skipped and reported as `bad-file`. The verification report excludes Templates from the per-type sums and compares files only with `--files`; a mismatch makes the command exit 1. Verified on the dev fixture plus a synthetic files directory (second run creates 0, verification OK).

Step 22 (2026-12-10, e2e `e2e/import-itcrm.e2e.ts`): the dev fixture (SQLite built from `docker/schema.sql` + `seed.sql` in a temp dir) is imported with the real CLI (`--admin alice`) into the spec's own clone of the e2e template, so other specs never see it. Checked: the list of project SPRING-GALA shows its record; the record page shows the mapped fields under their itcrm labels; IDPerson owner rule (John's record is 404 for admin Alice, readable by John); the project page shows its description and the imported Orders `Changes` entry in the history panel; the calendar week of 2024-01-01 shows the RemindDate event and a click opens it. Not covered by the e2e: `--files` (covered by server tests in step 21). AC ticks: #1 with the documented deviation that a live MariaDB URL is refused (use a mysqldump); #2, #3, #5 by the unit and server tests of steps 18-20 plus this e2e for the history panel; #7: no credentials were read, used or logged (step 21 disclosed one accidental grep match of two non-secret config lines in `faili/config/core.php`, see BATON.log.md).

2026-12-10 owner decision: the LIT-25 owner rule is REVERTED. lit_record.ownerId is a plain data field with no access meaning (no owner-only visibility, no hand-off, no owner-gated redact). Queued as BATON.md Order steps 1-10; decision-1 will be superseded by decision-2 (step 9).

2026-12-10 reversal (decision-2): IDPerson -> ownerId stays as a plain value with no access meaning; imported records are visible to everyone who may read them otherwise. The dry run's owner-only counts and report lines are removed; the history ownerId replay is an ordinary field change.
<!-- SECTION:NOTES:END -->
