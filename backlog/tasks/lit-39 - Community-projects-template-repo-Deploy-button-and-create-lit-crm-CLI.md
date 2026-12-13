---
id: LIT-39
title: 'Community projects: template repo, Deploy button and create-lit-crm CLI'
status: Done
assignee: []
created_date: '2026-12-13 10:39'
updated_date: '2026-12-13 11:51'
labels:
  - feature
dependencies: []
priority: high
ordinal: 35000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Let anyone create a lit-crm project and deploy it with push-to-deploy. lit-crm becomes a GitHub template: extensions plug in through extension points only (no core file surgery), a project manifest lists the extensions and the build installs them, a first deploy on Vercel + Neon is safe by default, the README has a Deploy button, and `bunx create-lit-crm` scaffolds, links and upgrades projects. Plan and step order: BATON.md (owner decisions 2026-12-13). Overwatch (lit-crm-overwatch TASK-119) is the first adopter.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Extensions can add a server handle and declare npm dependencies; no consumer needs to rewrite core files
- [x] #2 A project manifest lists extensions (local path or git at a pinned ref); vercel-build installs them; franklin default unchanged
- [x] #3 A fresh Neon database plus documented env is enough for a first deploy, and a public deploy is gated by default (no open login picker)
- [x] #4 README has a Deploy-to-Vercel button and an 'Updating from upstream' section; template CI runs check, lint and unit tests
- [x] #5 create-lit-crm scaffolds a project from a lit-crm ref, sets the upstream remote, writes the manifest, and its link/upgrade commands are tested with a mocked command runner
- [x] #6 A fresh-eyes verifier scaffolds a project from an empty directory and builds it
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
L1 (Session 39): extensions may ship src/extensions/<id>/hooks.server.ts exporting handle; src/extensions/serverHooks.ts discovers them (id order) and src/hooks.server.ts runs them via sequence before core's handle (paraglide, session, /x/ guard). A handle that returns without resolve ends the request (gate pattern). Unit tests in serverHooks.test.ts; README Extensions updated.

L2 (Session 40): extension.json may list dependencies/devDependencies with exact versions. scripts/extensions/deps.ts reads and plans them; ext install refuses ranges/tags/urls before copying, adds new packages with bun add --exact [--dev], never changes a package core's package.json lists (same exact version skipped, other spec reported as a conflict, core kept). ext uninstall leaves packages and lists them. Tests: scripts/extensions/deps.test.ts. README Extensions documents it.

L3 (Session 41): lit-crm.extensions.json at the repo root lists extensions ({ source: local path | git URL, path?, ref? }; git sources need a full commit sha). `bun run ext sync` (scripts/extensions/manifest.ts) installs every entry with --force: local paths where they are (an entry that already is src/extensions/<id> is left in place), github.com via the codeload tarball, other git hosts via a shallow fetch of the sha. Synced folders are gitignored by a self-ignoring .gitignore that sync writes in src/extensions/ and src/routes/(app)/x/. vercel-build runs ext sync; the default manifest pins franklin at 85d7a5b (unchanged demo deploy); scripts/install-franklin-extension.sh removed. hooks.server.ts now counts as an extension entry point. Tests: scripts/extensions/manifest.test.ts (local git fixture repo).

L4a (Session 42): fresh Neon-like DB is migratable: neondb_owner (CREATEROLE, not superuser) applied all migrations on empty postgres:17 and can SET ROLE lit_app. prisma/migrationUrl.ts resolves the migrate URL as DIRECT_URL, else DATABASE_URL_UNPOOLED (Vercel Neon integration), else DATABASE_URL; prisma.config.ts uses it. vercel-build no longer copies .env.example (its localhost DIRECT_URL shadowed the integration env). App starts with only DATABASE_URL(_UNPOOLED) + AUTH_SECRET. Gate = L4b, first-run docs + full .env.example = L4c.

L4b (Session 43): core access gate src/lib/accessGate.server.ts, first in hooks.server.ts. LIT_ACCESS_PASSWORD set = HTTP Basic auth (any user); unset + VERCEL_ENV=production = 503 'Set LIT_ACCESS_PASSWORD' page; unset elsewhere = open; 'off' = open on purpose. 7 unit tests + preview smoke. README 'Access gate'.

L4c (session 44): README 'First run: users and demo data' (fresh DB = schema + RLS roles + 3 system types, no users; first admin via one owner-role SQL INSERT, verified on postgres:17 with a Neon-like owner; franklin via ext sync brings no data; seeds loader is destructive). .env.example lists every variable with a comment (DATABASE_URL_UNPOOLED, SHADOW_DATABASE_URL, LIT_ACCESS_PASSWORD, VERCEL_ENV, test-only vars).

L5 (session 45): vercel.json (regions fra1, change to the Neon DB region), .github/workflows/ci.yml (bun install --frozen-lockfile, prisma generate, paraglide-js compile, check, lint, vitest --project unit; no secrets; verified in a fresh clone with empty env: the two generate steps are required, then all green), README 'Create your own project' with Deploy-to-Vercel button (env AUTH_SECRET + LIT_ACCESS_PASSWORD, Neon via stores integration neon/neon, slugs unverified until the owner's live click) and 'Updating from upstream' (--allow-unrelated-histories the first time from a template copy).

L6 (Session 46): packages/create-lit-crm (bun TS, bin src/cli.ts, no runtime deps, own tsconfig/vitest config; test + check scripts, run in CI). create-lit-crm <dir> [--ref] [--no-demo] [--ext <path | url#sha[:subdir]>]: ref defaults to highest vX.Y.Z tag else main; git init, upstream remote, shallow fetch, project commit on top of the upstream commit (upgrades are plain merges), manifest (franklin unless --no-demo, plus --ext), .env from .env.example, bun install, ext sync. LIT_CRM_SOURCE overrides the source. All commands go through an injectable Run. Tests: 13 with a local fixture git repo; smoke against this repo --no-demo ok. Root package.json has no bin, so bunx github:... does not run it yet.

L7 (session 47): `create-lit-crm link [--dry-run]` (gh repo create --private --source . --push, vercel link, vercel git connect, vercel integration add neon with a dashboard fallback; done steps skipped) and `create-lit-crm upgrade [--ref]` (fetch upstream ref, default latest vX.Y.Z tag else main; merge; bun install, ext sync, check; refuses a dirty tree; UpgradeConflict lists files + finish/abort steps) in packages/create-lit-crm/src/commands.ts. Mocked-runner tests + one real-git conflict test; 28/28. No real cloud commands run.

L8 (session 48): fresh-eyes verification. create-lit-crm from an empty dir (--no-demo and demo) scaffolds cleanly (upstream, manifest, franklin only in demo). FINDING: fresh projects do not build until `bunx prisma generate` is run by hand (scaffold never generates, no postinstall); fixed in L9. After generate both build; demo migrates on empty postgres:17 as a Neon-like owner; production gate verified (503 setup page unset; 401/401/303 with password; /login 200). L1 ordering mutations caught. AC #1-#5 hold, #6 pending L9.

L9 (session 49): core postinstall `svelte-kit sync && prisma generate` (bun runs postinstall before prepare; Prisma needs .svelte-kit/tsconfig.json). Fresh --no-demo scaffold from an empty dir now builds with no other command; clean tree; CI-like env -i install generates the client. AC #6 holds; all ACs checked; Done.
<!-- SECTION:NOTES:END -->
