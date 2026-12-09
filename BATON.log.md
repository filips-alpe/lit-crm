# BATON log (agent-owned: append/Edit only)

Status: running

## Done

- Session 1: branch `concurrent-edits` (already existed); added pure `src/lib/recordMerge.ts` (mergeRecordChanges, sameValue, recordVersion, RecordConflictError) + `src/lib/recordMerge.test.ts` (10 tests, unit project; placed outside `src/lib/server` because the unit project excludes it). Verified: check 0 errors, vitest unit green, prettier/eslint clean on new files. Not verified: `bun run lint` fails only on pre-existing `project.inlang/.lix/README.md` prettier warning (untouched); no DB tests (not needed this step).

## Next step

Step 2: repo `updateRecord(id, input, { expectedVersion })` in `src/lib/server/repos/records.ts`, atomic via `updateMany({ where: { id, updatedAt } })`, using `$lib/recordMerge` (retry once on clean merge, throw `RecordConflictError` with current record, conflicts, last editor from history; distinguish deleted). Add a database test (two writers from the same version). Note: server tests need the docker-compose throwaway Postgres.
