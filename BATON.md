# BATON: community projects (LIT-39): template repo, Deploy button, create-lit-crm CLI

Each run is a fresh session that does ONE step, then stops. The runner starts
the next run. Never do two steps in one run.

## How to run a step

1. Read this file, `BATON.log.md`, `AGENTS.md`, `CLAUDE.md`, and `backlog task view LIT-39 --plain`. Read only the code the step names.
2. Do the single "Next step" in the log. Nothing else. Work solo, no subagents.
3. Verify with a timeout on each: `bun run check`, `bun run lint`, `bunx vitest run --project unit`, `bun run build` when routes, hooks, config or the build script changed, plus the step's own check. Tests that touch the database use a throwaway `postgres:17` container on `127.0.0.1:5441` (start it, apply migrations with a `DIRECT_URL`/`DATABASE_URL` override, stop it after). Port 5433 belongs to another project: never use it, and never touch any other database.
4. Update `BATON.log.md` only, never this file: append one "- Session N: ..." line under "## Done" (step id, what was verified, what was not) and Edit "## Next step" to the next item in Order. When Order is exhausted set `Status: done`. Add implementation notes to LIT-39 with the `backlog` CLI (never edit task files by hand). Do this before committing.
5. Commit everything in ONE commit ending `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; `git status --porcelain` must then be empty. Report in 2 lines and stop.

If verification fails and you cannot fix it, do NOT commit; write what failed under "Next step" and stop (the runner halts).

If a step needs an owner decision this file does not settle, do NOT guess: write the question under "Next step", set `Status: blocked`, commit, stop.

A step that cannot finish in one hour does its first part, then writes the rest as a new step (e.g. L4b) right after it in the log's Next step.

Known noise: `bun run lint` warns on `project.inlang/.lix/README.md` (pre-existing, leave it). Full parallel vitest runs have shown load flakes in `context.test.ts` / `history.test.ts`; re-run those files alone before calling them failures.

## Owner decisions (2026-12-13)

- Goal: anyone can create a lit-crm project and deploy it with push-to-deploy. Shape: lit-crm is a GitHub template (option 1) plus a `create-lit-crm` CLI on top (option 2). Core as an npm package (option 3) and a Docker image are out of scope.
- A project is a copy of this repo (template or CLI), with `upstream` pointing here. Projects never edit core files; everything project-specific is an extension (local folder or git source) listed in the project manifest. Core updates reach projects with `git pull upstream` (or the CLI's `upgrade`).
- The existing extension system (`src/extensions/<id>/`, `scripts/ext.ts`, `extension.json`, README "Extensions") is the base: extend it, don't replace it.
- Hosting target: Vercel + Neon (Vercel's Neon integration provides the database). Keep `adapter-vercel` as the default.
- Overwatch (`../lit-crm-overwatch`, TASK-119) is the first adopter: it will merge this template into its repo. It needs L1, L2, L3 and L5. Its access gate (`../lit-crm-overwatch/deploy/gate.ts`, read-only for you) is the model for L4's core gate.
- Assumptions (the owner can overrule): the CLI lives in this repo at `packages/create-lit-crm/` and is excluded from the app's build, check and vitest projects; the manifest file is `lit-crm.extensions.json` at the repo root; extensions installed from the manifest are build output (gitignored), local extensions under `src/extensions/` are committed.

## Order (one run each, under an hour)

- L1. Extension server hooks: an extension may ship `hooks.server.ts` exporting `handle`; core's `src/hooks.server.ts` discovers them (same discovery style as renderers/nav) and runs them in id order before core's own handle via `sequence`. Core's hooks file stays the only `hooks.server.ts`. Unit test the composition (order, a hook that returns early, none installed). README "Extensions" lists the new point.
- L2. Extension npm dependencies: `extension.json` may list `dependencies` with exact versions (and `devDependencies`); `ext install` adds them with `bun add` (exact), refuses ranges, and reports conflicts with versions core already pins. `ext uninstall` leaves packages and says so. Tests in `scripts/` style; README.
- L3. Project manifest `lit-crm.extensions.json`: entries `{ "source": "<local path | git URL>", "path"?: "<subdir>", "ref"?: "<commit sha>" }` (git sources require a full sha). New `bun run ext sync` installs every entry (`--force`), local paths in place, git via shallow fetch of the sha (or the codeload tarball for github.com). `vercel-build` runs `ext sync` instead of `scripts/install-franklin-extension.sh`; the default manifest holds franklin at the script's current `SEEDS_REF` so the demo deploy is unchanged; delete the script. Gitignore manifest-installed output. Tests with a local git fixture repo.
- L4. Safe first deploy on a fresh database. (a) Check that `prisma migrate deploy` against an empty DB as a Neon-like owner role (CREATEROLE, not superuser; reproduce on the 5441 container) succeeds, and that the app starts with only the env Vercel's Neon integration sets (find its variable names in Vercel/Neon docs via context7; map `DIRECT_URL` if needed). (b) Core access gate, ported from Overwatch's `deploy/gate.ts` as a core hook: on when `LIT_ACCESS_PASSWORD` is set; when `VERCEL_ENV=production` and it is not set, serve a "set LIT_ACCESS_PASSWORD" page instead of the open login picker (LIT-10 real auth is still open). (c) First-run admin/demo data: document what a new project gets with and without franklin. `.env.example` lists every variable with a comment. Split into L4b if needed.
- L5. Template polish: `vercel.json` (region default, overridable), `.github/workflows/ci.yml` (bun install, check, lint, unit; no secrets), README "Create your own project" section with the Deploy-to-Vercel button (clone URL, required env, Neon integration in the button URL: look the parameters up in the Vercel docs via context7) and "Updating from upstream" (`git remote add upstream`, `git pull upstream main`, `bun run ext sync`). Check the button URL parses; do not click it.
- L6. CLI scaffold `packages/create-lit-crm/` (TypeScript on bun, `bin: create-lit-crm`, no runtime deps unless one prompt library is clearly worth it): `bunx create-lit-crm <dir> [--ref <tag|sha>] [--no-demo] [--ext <source>]...` fetches lit-crm at the ref (default: latest tag, else main), `git init`, sets `upstream`, writes `lit-crm.extensions.json` (franklin unless `--no-demo`), writes `.env` from `.env.example`, `bun install`, `ext sync`, first commit. Source overridable by `LIT_CRM_SOURCE` for tests. Tests: scaffold from a local fixture clone into a temp dir. Exclude `packages/` from the app's tsconfig, eslint scope as needed and vitest projects; give the package its own test script.
- L7. CLI `link` and `upgrade`. `create-lit-crm link` (run inside a project): prints then runs `gh repo create --private --source . --push`, `vercel link`, `vercel git connect`, and adds Neon through the Vercel integration if the vercel CLI supports it (else prints the dashboard step); `--dry-run` prints only. `create-lit-crm upgrade [--ref]`: fetch upstream, merge the ref, `ext sync`, run check; stops on conflicts with clear instructions. All external commands go through one injectable runner; tests use a mocked runner. Runs never execute the real cloud commands.
- L8. Fresh-eyes verification (a session that did not build L1-L7): from an empty temp dir, `create-lit-crm` with `LIT_CRM_SOURCE` = this repo, `--no-demo` and with demo; build both; migrate one against the 5441 container and load `/` with and without `LIT_ACCESS_PASSWORD` under `VERCEL_ENV=production`; check every LIT-39 AC; mutation-check L1's ordering test. Findings become new steps (L9...). Then mark LIT-39 Done only if every AC holds, and set `Status: done`.

## Owner-only actions

- npm: publish `create-lit-crm` (check the name is free first) after L8; until then it runs as `bunx github:filips-alpe/lit-crm#<tag>` or from a checkout.
- GitHub: tick "Template repository" on filips-alpe/lit-crm (already public), and tag a first release (e.g. `v0.1.0`) after L8.
- Live check: click the Deploy button once with a real Vercel + Neon account; run `create-lit-crm link` for real once.
- Still open from the previous baton (do NOT queue work for them): (A) point-check function vs (B) trimmed oracle; existing `ownerId` data becoming visible before the migrations go to staging/prod; whether `ownerId` gets an editable UI; applying the pending migrations to staging/prod.

## Rules

- Branch: all steps commit on `main`. Never push, never create cloud resources, never touch Neon or Vercel. `../lit-crm-seeds` and `../lit-crm-overwatch` are read-only here.
- TypeScript: no `any`. Library APIs (Vercel, Neon, SvelteKit, Prisma, bun): check current docs with context7 before using them.
- Previous baton's history: `git show c6aa4ea:BATON.md` and `git log --grep BATON`.
