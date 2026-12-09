# BATON log (agent-owned: append/Edit only)

Status: running

## Done

- Session 1: branch `concurrent-edits` (already existed); added pure `src/lib/recordMerge.ts` (mergeRecordChanges, sameValue, recordVersion, RecordConflictError) + `src/lib/recordMerge.test.ts` (10 tests, unit project; placed outside `src/lib/server` because the unit project excludes it). Verified: check 0 errors, vitest unit green, prettier/eslint clean on new files. Not verified: `bun run lint` fails only on pre-existing `project.inlang/.lix/README.md` prettier warning (untouched); no DB tests (not needed this step).
- Session 2: `updateRecord(id, input, { expectedVersion, base? })` in `src/lib/server/repos/records.ts`: atomic `updateMany` on `updatedAt`, one retry on a lost race, 3-way merge via `$lib/recordMerge` when `base` is given (else every differing field conflicts), `RecordConflictError` with current, conflicts and last editor (from `lit_record_history`); a record the editor can no longer see reports as deleted. Projects/mentions are written in a second update after the guarded scalar write (updateMany has no nested writes). 5 new DB tests in `records.test.ts`. Verified: full server project 276 pass (throwaway postgres:17 on 127.0.0.1:5441, now stopped; 5433 is another project's DB), unit 319 pass, check 0 errors, eslint clean; `bun run lint` only the pre-existing `project.inlang/.lix/README.md` warning. Not verified: true parallel (non-sequential) writers; lastEditor content not asserted.

## Next step

Step 3: core record form and route (`src/routes/(app)/data/[id]/+page.server.ts` ~line 132 and its form): hidden version field (`recordVersion(updatedAt)`) plus base values, pass `{ expectedVersion, base }`, on `RecordConflictError` re-render a conflict screen with both values per clashing field and the typed input kept; user picks per field. Add Latvian and English text (humanId keys in all `messages/*.json`), svelte-autofixer on changed components, a client test, and a Playwright two-context check if e2e runs locally. For a throwaway DB: `docker run --rm -d -p 127.0.0.1:5441:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=lit_test postgres:17-alpine`, then `prisma migrate deploy` with it as DATABASE_URL/DIRECT_URL and `TEST_DATABASE_URL` set.
