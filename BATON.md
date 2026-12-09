# BATON: close the concurrent-edit gaps, then LIT-23 soft delete

Each run is a fresh session that does ONE step, then stops. The runner starts
the next run. Never do two steps in one run.

## How to run a step

1. Read this file, `BATON.log.md`, `AGENTS.md`, `CLAUDE.md`. Read only the code the step names.
2. Do the single "Next step" in the log. Nothing else. Work solo, no subagents.
3. Verify with a timeout on each: `bun run check`, `bun run lint`, `bunx vitest run --project unit`, plus the step's own check. Tests that touch the database use a throwaway `postgres:17` container on `127.0.0.1:5441` (start it, apply migrations with a `DIRECT_URL`/`DATABASE_URL` override, stop it after). Port 5433 belongs to another project: never use it, and never touch any other database. e2e runs set `E2E_DATABASE_URL` to the 5441 container.
4. Update `BATON.log.md` only, never this file: append one "- Session N: ..." line under "## Done" (what was verified, what was not) and Edit "## Next step" to the next item in Order. When Order is exhausted set `Status: done`. Do this before committing.
5. Commit everything in ONE commit ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git status --porcelain` must then be empty. Report in 2 lines and stop.

If verification fails and you cannot fix it, do NOT commit; write what failed under "Next step" and stop (the runner halts).

Known noise: `bun run lint` warns on `project.inlang/.lix/README.md` (pre-existing, leave it).

## Why, and the rules

- The concurrent-edits baton (sessions 1 to 5, commits up to `b4f27e4`) left three gaps, recorded in its Session 5: (a) project links and mention resets are written in a second update after the guarded scalar write, so they are neither version-checked nor atomic with it; (b) no test with truly parallel writers; (c) the conflict screen was never seen in a real browser. The extension `../lit-crm-broki` depends on this guard, so the gaps close before new features.
- Then LIT-23 (`backlog/tasks/lit-23 - Record-soft-delete-restore-and-purge-itcrm-three-state-delete.md`): its six acceptance criteria are the spec. It is unblocked, high priority in milestone m-2, and lists no owner decision.
- Branches: steps 1 to 3 on `concurrent-edits`. Step 4 creates `soft-delete` from the `concurrent-edits` HEAD; steps 4 to 7 stay on it. Touch no other branch.
- Local only: no push, no deploy, no production or Neon database, never read or print env files.
- No TypeScript `any`. Use bun. Svelte 5: run svelte-autofixer on every component you change. i18n keys: humanId, added to all `messages/*.json` (see AGENTS.md).
- Keep row-level security and history behaviour as is unless a step says otherwise. Writes stay inside the scoped `prisma` client (`src/lib/prisma.ts`), which forbids interactive `$transaction(async tx => ...)`: atomicity comes from one Prisma operation (nested writes) or `$transaction([...])`.
- Existing callers keep working: `expectedVersion` stays optional at the repo level.

## Design (decided)

Gaps:
- One guarded write: when `expectedVersion` is given, `updateRecord` issues a single `prisma.record.update({ where: { id, updatedAt: new Date(expectedVersion) }, data })` carrying scalars and the nested `projects` / `mentions` writes together (Prisma 7 accepts non-unique filters next to `id` in `update`'s `where`). A not-found error (P2025) means the version moved: re-read, report deleted vs changed, merge and retry once exactly as now. Remove the separate `updateMany` + follow-up update in `updateGuarded`.
- Project links take part in the merge: `base` may carry `projectIds`; compare as sorted sets; both sides changing them differently is a conflict on field `projectIds`, rendered on the conflict screen like any other field. The core form already posts `_base`: add the loaded project ids to it.
- Parallel test: N (at least 20) rounds of two `updateRecord` calls started together with `Promise.all` from the same version, as two different users. Each round: exactly one write lands first; the other either merges cleanly (different fields) or throws `RecordConflictError` (same field); the final row and history never drop a change silently.
- Browser check: a Playwright e2e `e2e/record-conflict.e2e.ts` with two browser contexts editing the same record: same field gives the conflict screen, picking "mine" saves it; different fields save without a screen.

LIT-23:
- Status lives on the existing `status` column (`RecordStatus.ACTIVE` / `INACTIVE`); no new columns, no new tables.
- Repo: `deactivateRecord(id, { expectedVersion? })` and `restoreRecord(id, { expectedVersion? })` go through `updateRecord` (so WRITE is checked, the history row is an UPDATE whose `changed` contains `status`, and the version guard applies). `purgeRecord(id)` hard-deletes only an INACTIVE record (else a typed error) with today's cascade of project links and mentions. The current `deleteRecord` becomes `purgeRecord`; every caller is updated, none is left hard-deleting an ACTIVE record.
- RLS: an INACTIVE record stays readable to whoever could read it; the gateway still sees ACTIVE only. If a policy needs changing, it is a new migration, and `scripts/rls-oracle.ts` gains a deactivate/restore step and passes.
- UI: Delete on an ACTIVE record deactivates. Deactivated records are hidden from the default list and shown with a deleted style when "show deleted" is on. The detail page of a deactivated record says so and offers Restore and Purge (Purge behind a confirm in the page, not a browser `confirm()` dialog). History panel labels status changes "deleted" / "restored" in English and Latvian.

## Order

1. Gap (a): single guarded `update` with nested writes; `projectIds` in base and merge (pure helper unit tests first, then repo). DB tests: a project-only change from a stale version is guarded; mixed field + project change lands atomically; existing records tests pass. Form posts project ids in `_base`; route test covers a `projectIds` conflict.
2. Gap (b): the parallel-writers DB test from Design. If it exposes a real lost update, fix it in this step; if the fix is larger than one sitting, commit the failing test as `it.fails` with the finding written in the log, and make the fix the next step.
3. Gap (c): `e2e/record-conflict.e2e.ts` from Design, run against the 5441 container. If the e2e setup cannot run locally, record exactly why under "Next step" and stop.
4. LIT-23 repo + RLS: create branch `soft-delete`; `deactivateRecord`, `restoreRecord`, `purgeRecord` with DB tests (WRITE needed, INACTIVE readable to readers, hidden from the gateway, purge refuses ACTIVE, history row carries `status`); rls-oracle deactivate/restore step passes; existing hard-delete tests updated.
5. LIT-23 routes + UI: record page and list row actions, deleted style, detail banner with Restore / Purge, history label; en/lv keys; client/component tests.
6. LIT-23 e2e (deactivate, show deleted, restore, purge) against the 5441 container; tick the ticket's acceptance criteria that are verified, set it Done only if all six are, and note anything left in its Implementation Notes.
7. Fresh-eyes review of both branches against "Design": fix or record gaps, run unit, client and full server projects plus the e2e specs touched, then set `Status: done` in the log.
