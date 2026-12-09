# BATON: URGENT, lit-crm core: no lost work on concurrent record edits

Each run is a fresh session that does ONE step, then stops. The runner starts
the next run. Never do two steps in one run.

## How to run a step

1. Read this file, `BATON.log.md`, `AGENTS.md`, `CLAUDE.md`. Read only the code the step names.
2. Do the single "Next step" in the log. Nothing else. Work solo, no subagents.
3. Verify with a timeout on each: `bun run check`, `bun run lint`, `bunx vitest run --project unit`, plus the step's own check. Tests that touch the database use the repo's existing throwaway Postgres setup (`docker-compose.yml`); never touch any other database.
4. Update `BATON.log.md` only, never this file: append one "- Session N: ..." line under "## Done" (what was verified, what was not) and Edit "## Next step" to the next item in Order. When Order is exhausted set `Status: done`. Do this before committing.
5. Commit everything in ONE commit ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git status --porcelain` must then be empty. Report in 2 lines and stop.

If verification fails and you cannot fix it, do NOT commit; write what failed under "Next step" and stop (the runner halts).

## Why, and the rules

- A customer's current scheduler (Schedulebull) loses work when two people edit the same thing. The extension `../lit-crm-broki` (schedule board, TASK-12) needs lit-crm core to refuse stale writes. Core has none: `updateRecord(id, input)` in `src/lib/server/repos/records.ts` (~line 455) does a blind `prisma.record.update({ where: { id }, data })` (~line 505); the only core caller is `src/routes/(app)/data/[id]/+page.server.ts` (~line 132).
- Local only: no push, no deploy, no production database, never read or print env files. Work on a new branch `concurrent-edits` from the current HEAD; do not touch other branches.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md).
- Keep row-level security and history behaviour exactly as is. The write must stay inside the same access path (`withAccess`, RLS, history entry).
- Do not break existing callers: the new version argument is optional at the repo level, required by the core form route and by extensions that opt in.

## Design (decided)

- Version token: the record's `updatedAt` as an ISO string with millisecond precision (it is `Timestamptz(3)`).
- Repo: `updateRecord(id, input, { expectedVersion })`. When given, apply atomically as `updateMany({ where: { id, updatedAt: expected } })`; zero rows means conflict. Distinguish deleted from changed. Throw a typed `RecordConflictError` carrying the current record, the fields that differ from the caller's base, and the last editor if history has it.
- Field-level merge helper (pure, in `src/lib/server/` or `$lib`): given base, current and incoming, changes to different fields merge, the same field with a different value is a conflict. Used by the repo to retry once automatically when there is no real conflict.
- Core form: hidden version field; on conflict re-render with both values per clashing field and the user's typed input kept; user picks per field. No silent overwrite.
- Extensions: export the helper and error type so extension routes can use them.

## Order

1. Pure merge helper and `RecordConflictError`, with unit tests (different fields merge, same field conflicts, equal values are not a conflict, deleted).
2. Repo `updateRecord` with `expectedVersion`, atomic. Database test: two writers from the same version; the second gets a conflict or a clean merge, neither change is lost silently. Existing tests still pass.
3. Core record form and route: version field, conflict screen with per-field choice, typed input preserved, Latvian and English text. Client test plus a Playwright check with two browser contexts if the e2e setup runs locally.
4. Document the extension API (version token, error, helper) in the README "Extensions" section, and add a backlog ticket in `backlog/tasks/` following the existing naming, marked done.
5. Fresh-eyes review of the whole branch against "Design": fix or record gaps, run the full unit and client projects, then set `Status: done` in the log.
