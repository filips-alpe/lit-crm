# BATON log (agent-owned: append/Edit only)

Status: active

Previous baton (concurrent edits, sessions 1 to 5, done) is in git history up to `b4f27e4`.

## Done

- Session 1 (step 1, branch `concurrent-edits`, fast-forwarded to main's baton commit): `updateGuarded` is now ONE `prisma.record.update` filtered on `updatedAt` carrying columns + nested project/mention writes and an explicit `updatedAt` (Prisma does not bump it for relation-only updates; an updatedAt-only change writes no history row). P2025 re-reads: version moved means retry/conflict, otherwise the write's own error surfaces. `projectIds` takes part in the merge as a sorted set (`sameFieldValue` in `recordMerge.ts`); conflict `current` carries `projectIds`; the form's `_base` now includes `projectIds` (`editBaseJson`), the route labels the field "Projects". Verified: unit tests for the helper and `editBaseJson`; DB tests (project-only change moves the version, stale project-only clash refused with and without base, both merge directions, field+project lands together and a failing link rolls the field back); route 409 on `projectIds`; `bun run check` clean, eslint clean, unit 327/327, full server project 287/287 on the 5441 container. `bun run lint` exits 1 only on prettier warnings for `BATON.md` (as committed in 8fdbd2f, this file is not mine to edit) and the known `.lix` README. Not verified: the conflict screen in a browser (step 3); it shows project ids raw, not names.
## Next step

2. Gap (b): the parallel-writers DB test (see BATON.md Order 2).
