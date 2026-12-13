# lit-crm

A CRM built around typed records. A type defines a record's fields and how it is displayed, so one shared record table can hold letters, diary entries, accounts or anything else.

The demo data is Benjamin Franklin's world: 25,827 records from Founders Online and Wikidata, with 17 of the people around him as users, plus 217 documents and 413 linked entities from volumes I–II of Lipscomb & Bergh's _Writings of Thomas Jefferson_ (Jefferson dataset, with record mentions). It lives in its own repository, [lit-crm-seeds](https://github.com/filips-alpe/lit-crm-seeds); see [Franklin and Jefferson demo data](#franklin-and-jefferson-demo-data). This repo ships only a tiny fixture.

Built with SvelteKit 2, Svelte 5, TypeScript, Prisma 7 with PostgreSQL, Tailwind and daisyUI, and paraglide (English and Latvian). It deploys to Vercel.

## Getting started

Requires [bun](https://bun.sh) and Docker.

```sh
bun install                # its postinstall runs svelte-kit sync + prisma generate
cp .env.example .env       # set AUTH_SECRET
docker compose up -d       # starts Postgres on host port 5433
bunx prisma migrate dev    # applies migrations (rerun `bunx prisma generate` after schema changes)
bunx prisma db seed        # loads a small fixture (users alice and bob, one type, one project, three records, one mention)
bun run dev
```

Log in by picking a user on the login screen.

> `bunx prisma db seed` deletes all users, projects, types and records in the database that `DATABASE_URL` points at before loading the fixture.

## Create your own project

A project is a copy of this repository with `upstream` pointing back here. Keep core files as they are and put everything project-specific in [extensions](#extensions) listed in [`lit-crm.extensions.json`](#project-manifest-lit-crmextensionsjson), so core updates merge cleanly.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Ffilips-alpe%2Flit-crm&project-name=lit-crm&repository-name=lit-crm&env=AUTH_SECRET&envDescription=AUTH_SECRET%3A+a+long+random+string+%28openssl+rand+-base64+32%29.&envLink=https%3A%2F%2Fgithub.com%2Ffilips-alpe%2Flit-crm%23create-your-own-project&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this repository into your GitHub account, creates a Vercel project with push-to-deploy, and adds a Neon Postgres database through Vercel's Neon integration (which sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`). It asks for one variable, `AUTH_SECRET`: a long random string, e.g. `openssl rand -base64 32`. The app refuses to start without it.

The deployed site is open: login is username-only, which makes a ready demo. Add your project's own auth before real data goes in, or set the optional `LIT_ACCESS_PASSWORD` meanwhile (see [Access gate](#access-gate-lit_access_password)).

The first build applies every migration to the empty database. Then [create the first admin](#first-run-users-and-demo-data). `.env.example` lists every other variable; file attachments default to local disk, which does not persist on Vercel, so set the `S3_*` variables if you need them (see [File storage](#file-storage-attachments)).

Without the button: use **Use this template** on GitHub (or clone), then import the repository in Vercel and add the Neon integration from the Vercel Marketplace.

From the command line, `create-lit-crm` (in [`packages/create-lit-crm`](packages/create-lit-crm)) makes the same kind of project locally:

```sh
bun packages/create-lit-crm/src/cli.ts ../my-crm [--ref <tag|sha|branch>] [--no-demo] [--ext <source>]...
```

It fetches lit-crm at the ref (default: the latest `vX.Y.Z` tag, else `main`), commits on top of it with `upstream` set (so updates are plain merges), writes `lit-crm.extensions.json` (franklin unless `--no-demo`, plus each `--ext`: a local path or `<git url>#<full sha>[:<subdir>]`), copies `.env.example` to `.env`, then runs `bun install` and `bun run ext sync`. `LIT_CRM_SOURCE` overrides where lit-crm is fetched from. Its tests: `cd packages/create-lit-crm && bun run test`.

Inside the project, two more commands:

- `create-lit-crm link [--dry-run]` connects it to GitHub, Vercel and Neon: `gh repo create <dir name> --private --source . --push`, `vercel link`, `vercel git connect`, `vercel integration add neon`. Each command is printed before it runs; `--dry-run` only prints them. Steps already done (an `origin` remote, a `.vercel/project.json`) are skipped, so a run that stopped halfway can be repeated. If your vercel CLI cannot add Neon, it prints the dashboard step instead. Afterwards set `AUTH_SECRET` and `LIT_ACCESS_PASSWORD` (`vercel env add ... production`) and push.
- `create-lit-crm upgrade [--ref <ref>]` fetches the ref from `upstream` (default: its latest `vX.Y.Z` tag, else `main`), merges it, then runs `bun install`, `bun run ext sync` and `bun run check`. It refuses a dirty working tree. On merge conflicts it stops, lists the files and prints how to finish (`git add -A && git commit --no-edit`, then install, sync, check) or give up (`git merge --abort`).

Functions run in `fra1` (Frankfurt), set by `regions` in `vercel.json`. Put them next to your database: if your Neon database is in another region, change that one line to the matching [Vercel region](https://vercel.com/docs/regions).

CI (`.github/workflows/ci.yml`) runs `bun run check`, `bun run lint` and the DB-free `unit` tests on every push and pull request. It needs no secrets.

### Updating from upstream

A copy made with the button or **Use this template** has no shared history with this repository, so the first merge needs `--allow-unrelated-histories`; a `git clone` or a `create-lit-crm` project does not.

```sh
git remote add upstream https://github.com/filips-alpe/lit-crm.git   # once
git pull upstream main             # first time from a template copy: add --allow-unrelated-histories
bun install
bun run ext sync                   # reinstall the extensions your manifest lists
```

Pushing the merge to your repository deploys it; the build applies any new migrations.

## Franklin and Jefferson demo data

The full datasets (Franklin, and Jefferson with its linked entities and record mentions), their loader and the Franklin renderers and dashboards are in [lit-crm-seeds](https://github.com/filips-alpe/lit-crm-seeds). With the schema migrated (`bunx prisma migrate deploy`):

```sh
git clone https://github.com/filips-alpe/lit-crm-seeds ../lit-crm-seeds
(cd ../lit-crm-seeds && bun install && bun run seed --db "$DATABASE_URL")   # loads the data
bun run ext install ../lit-crm-seeds --path extension                       # renderers, dashboards, messages
bun run dev
```

The loader writes the Jefferson records after the Franklin ones and, when the database has the `lit_record_mention` table, the mentions that the best pages show. `bun run seed` there **deletes all users, projects, types and records** in the target database first, and refuses to run without `--db`. The extension is optional but the data's types name its renderers (`rendererId`); without it they fall back to the default view and users get the generic dashboard.

You can also install straight from git: `bun run ext install https://github.com/filips-alpe/lit-crm-seeds.git --path extension`.

The extension's own tests import app code, so they run here once it is installed (`bunx vitest run`). Two of them also read seed data and need a checkout of lit-crm-seeds: set `SEEDS_DIR` (default `../lit-crm-seeds`), otherwise they are skipped.

## How it works

- **Types** (`/types`) set a record's fields. Each field has a kind and is stored in a column of the shared record table, chosen by its `writeTo`. The field kinds are in `src/lib/fields/registry.ts`.
- **Records** (`/data`) appear in a timeline with infinite scroll, and open in a modal or on their own page.
- **Owner** (`ownerId`, written by a user field): a plain data field naming a person. It gives no access of any kind: a record with an owner is visible and writable exactly as it would be without one, and the owner gets nothing from it (decision-2, reverting decision-1's owner-only rule and the hand-off).
- **Required project**: a type's layout may set `projects` to `required` or `exactlyOne` (type builder, "Projects on records"); the record form and its server action refuse a save that breaks it.
- **Renderers** give a type its own row, card and detail view. A type selects one with `rendererId`; without one it uses the generic view. The built-in renderers are in `src/lib/renderers`.
- **Best pages** (`/page/[id]`) show any record as one page assembled from its data: fields, text with linked mentions, where it is mentioned, related entities and sources. A section with no data is left out.
- **Dashboards** (`/`) are per user and get SQL aggregates plus capped record lists. See [`src/lib/dashboards/README.md`](src/lib/dashboards/README.md).

## Extensions

An extension lives in `src/extensions/<id>/`. Anything that exports from these paths is discovered automatically (types in `src/lib/extensions/types.ts`):

- `renderers/index.ts` exports `renderers: RecordRenderer[]`
- `dashboards/index.ts` exports `dashboards`, keyed by username
- `nav.ts` exports `navItems: NavItem[]` (links in the app navigation)
- `recordActions.ts` exports `recordActions: RecordAction[]` (`placement: 'detail'` shows on the record view)
- `shell/index.ts` exports `shell: ExtensionShell` (replace the layout or login screen, or set the home page)
- `githubLogin.ts` exports `githubAllowlist: Record<string, string>` (who may sign in with GitHub; see [Sign in with GitHub](#sign-in-with-github-github_client_id-github_client_secret))
- `hooks.server.ts` exports `handle: Handle` (a SvelteKit server handle). Core's `src/hooks.server.ts` stays the only hooks file: it runs every extension's `handle` in extension id order, before its own (locale, session, the `/x/` guard), so `event.locals.user` is not set yet. A handle that returns a response without calling `resolve` ends the request there, which is how an access gate works.

Pages and endpoints are plain SvelteKit routes. An extension ships them in a `routes/` folder, and `install` puts that folder at `src/routes/(app)/x/<id>/`, so `routes/items/[id]/+page.svelte` is served at `/x/<id>/items/<id>`. Loads, form actions, `+server.ts` endpoints, layouts and `./$types` all work as in any other route. Because the folder moves, its files import the rest of the extension through `$extensions/<id>/...` (or `$lib/...`), never by relative path out of `routes/`. Every request under `/x/` needs a signed-in user (`src/hooks.server.ts`), and data access goes through row-level security like the rest of the app.

```sh
bun run ext list
bun run ext install <path|git-url> [--path <subdir>] [--force]
bun run ext uninstall <id>
```

`--path` names the folder inside the source that holds the extension (its `extension.json`). If the extension has `messages/<locale>.json` files, `install` merges those keys into `messages/` and recompiles the paraglide messages (so `bun run check` is clean straight away); `uninstall` removes only the keys the install added and recompiles. A key the app already has with different text makes `install` fail without changing anything.

`uninstall` removes the routes folder too. Extensions run as code in the app, so only install ones you trust.

An extension that needs npm packages lists them in `extension.json` with exact versions:

```json
{
  "id": "clio",
  "dependencies": { "date-fns": "4.1.0" },
  "devDependencies": { "@types/x": "2.0.1" }
}
```

`install` adds them with `bun add --exact` (and `--dev`). It refuses ranges, tags and URLs (`^1.2.3`, `latest`, `github:...`) before copying anything. A package core's `package.json` already lists is never changed: the same exact version is skipped, any other spec is reported as a conflict and core's stays. `uninstall` leaves the packages installed (another extension may use them) and lists them so you can `bun remove` the unused ones.

### Project manifest: `lit-crm.extensions.json`

A project lists the extensions it uses in `lit-crm.extensions.json` at the repo root, and `bun run ext sync` installs every entry (replacing earlier installs). `vercel-build` runs `ext sync` before migrations, so a deploy gets exactly the extensions the manifest names, and a failed download stops the deploy before the database changes.

```json
{
  "extensions": [
    {
      "source": "https://github.com/filips-alpe/lit-crm-seeds",
      "path": "extension",
      "ref": "<full commit sha>"
    },
    { "source": "extensions/my-ext" }
  ]
}
```

- `source` is a local path (relative to the repo root) or a git URL. A git source needs `ref` set to a full commit sha (no branches or tags, so a build is reproducible); github.com sources are downloaded as a codeload tarball, other hosts with a shallow `git fetch` of that commit. A local path takes no `ref`.
- `path` is the folder inside the source that holds the extension, as for `install --path`.
- What `sync` installs is build output: it writes a `.gitignore` in `src/extensions/` (and `src/routes/(app)/x/`) listing those folders, so they are never committed. A local extension you develop in place, with `source` pointing at `src/extensions/<id>` itself, is left as is and stays committed.
- `sync` merges message keys into `messages/` like `install`. On Vercel that is part of the build; locally, do not commit those keys (`bun run ext uninstall <id>` removes them again).
- Dropping an entry does not uninstall it locally; run `bun run ext uninstall <id>`.

The default manifest holds the `franklin` demo extension at a pinned lit-crm-seeds commit; bump its `ref` to ship a newer one, or empty the list for a project without the demo.

### Concurrent edits

Core refuses stale record writes instead of overwriting them. An extension route that edits records opts in with the same pieces the core form uses:

- **Version token**: `recordVersion(record.updatedAt)` from `$lib/recordMerge` (the `updatedAt` as an ISO string, millisecond precision). Send it to the browser with the form and post it back.
- **Write**: `updateRecord(id, input, { expectedVersion, base })` from `$lib/server/repos/records`. `base` is the record's field values as the editor loaded them (post it as JSON next to the version). The write is atomic (`updateMany` guarded on `updatedAt`), runs through the same access path, RLS and history entry as before, and retries once if it loses a race. Without `expectedVersion` it behaves as before (blind write), so existing callers keep working.
- **Result**: changes to different fields merge automatically. If the same field was changed to a different value, `updateRecord` throws `RecordConflictError` (`$lib/recordMerge`) with `current` (the record as stored now, `null` and `deleted` when it is gone or no longer visible), `conflicts` (`{ field, base, current, incoming }` per clash) and `lastEditor` (`{ userId, at }` from history, or `null`). Nothing is written on conflict; show both values and let the user pick, keeping their typed input.
- **Helpers** from `$lib/recordMerge`: `mergeRecordChanges(base, current, incoming)` is the pure three-way merge, and `applyConflictPicks(values, base, conflicts, picks)` turns per-field `mine`/`theirs` choices into form values and a rebased `base` to resubmit at the current version.

The core record page (`/data/[id]`) answers a conflict with HTTP 409 and the `RecordConflict` screen; use it as the reference.

The `franklin` extension (in lit-crm-seeds) provides the renderers for the demo types and a dashboard for each demo user.

## Testing

```sh
bun run check                 # type check
bun run lint                  # prettier and eslint
bunx vitest run --project unit
bunx vitest run --project client
bunx vitest run --project server
bunx playwright test
bun run storybook            # component stories on :6006
bunx vitest run --project storybook   # stories as tests
```

The `server` and e2e suites write to their database, so they refuse to run against your dev data:

- **Server tests** truncate tables between cases and need a `TEST_DATABASE_URL` that differs from `DATABASE_URL`. `.env.example` has the setup steps.
- **e2e tests** (`bun run test:e2e`) need a local Postgres - `docker compose up -d postgres` is enough. See [End-to-end tests](#end-to-end-tests).
- `AUTH_SECRET` (16+ characters) must be set for the e2e server.

### End-to-end tests

```sh
docker compose up -d postgres   # or set E2E_DATABASE_URL to any local Postgres
bun run test:e2e
```

That single command does everything:

1. `e2e/global-setup.ts` creates a template database (`lit_crm_e2e_template`), runs `prisma migrate deploy` and the seed on it, and builds the app.
2. Each Playwright worker clones the template (`CREATE DATABASE … TEMPLATE`) into `lit_crm_e2e_w<N>` and starts its own `vite preview` server on port `4180+N` bound to that clone.
3. After the run the worker databases and the template are dropped.

`E2E_DATABASE_URL` (default: the docker-compose Postgres on `:5433`) selects the server; it must be `localhost`/`127.0.0.1`, and the dev database is never used.

Specs import `test`/`expect` from `e2e/fixtures.ts` rather than `@playwright/test`. Besides the normal fixtures it provides worker-scoped `db` (a `PrismaClient` bound to the worker's database, for arranging or asserting data), `workerDbUrl` and `serverUrl`; `baseURL` already points at the worker's server. `e2e/db-isolation.e2e.ts` is a worked example.

The e2e suite logs in as the fixture users `alice` (admin) and `bob` (not an admin); the fixture seed (`bunx prisma db seed`, not the Franklin data) also creates the permission fixtures (a private record, a record shared with hidden amounts through a group, one shared for writing, a hidden record) that `e2e/permissions.e2e.ts` exercises, including the admin screen.

## Permissions: grants on Postgres row-level security

Who may see and change what is data (groups, memberships, grants) enforced by Postgres row-level security, in the migrations `grants_tables` and `grants_rls` (the full rule list is the header comment of `grants_rls`). Two non-owner roles share one rule set: `lit_app` (the app, read and write) and `lit_gateway` (the AI-chat gateway, SELECT only, ACTIVE records and projects only). The acting user is the one named by `app.user_id` (`set_config('app.user_id', id, true)` per transaction); unset, empty, unknown or INACTIVE (admins too) means nobody and every table is empty. The table owner is not subject to the policies (no `FORCE ROW LEVEL SECURITY`), so migrations, seeds and app code that has not switched to `lit_app` behave as before.

- **Admin** (`lit_user.isAdmin`): everything, hidden records included.
- **Everyone else** never sees a `hidden` record. Without any grant they get WRITE on records they created or are assigned to, and on every record of a project they created or are assigned to.
- **Grants** go to a user or a group and have a scope (person: records whose creator or assignee is that person; project; type; record) and a level, READ or WRITE (WRITE includes read). All paths are OR-ed. A project grant covers the project's records and makes the project readable; the project row itself (edit, delete) belongs to its creator, assignee and admins.
- **Delete**: whoever may write a record may hard-delete it. A project is deleted by its creator, assignee or an admin. Links are visible when both ends are. Adding or removing a link needs WRITE on the record **and** the right to put records into the project: admin, the project's creator or assignee, or a WRITE grant on the project (a READ grant is not enough; the app refuses such a change with a 403 instead of ignoring it, and saving a record with an unchanged project list never touches the links).
- **Mentions** (`lit_record_mention`, the spans of a record's text that name another record, migration `mentions_rls`): visible only when both records they join are visible (the gateway: both ACTIVE). Insert and delete need WRITE on the source record and READ on the target, so a mention of a record you cannot see cannot be planted. Never updated. Editing a record's text drops all its mentions (a definer function, so mentions of records the editor cannot see go too). The best page (`/page/[id]`) runs on the scoped client: a name whose record you cannot see is plain text, not a link.
- **Amounts** (`sum`, `hours`, `total`): shown when any path to the record shows them (admin, implicit, or a grant without `hideAmounts`), else NULL. The restricted roles have no column privilege on them; the door is the view `lit_record_amount`. Every new `lit_record` column needs `GRANT SELECT (col) ON lit_record TO lit_app, lit_gateway`.
- **Users and types** are readable by active users; types are admin-write only; a user edits their own profile but only an admin changes username, status or `isAdmin`. **Groups, memberships, grants**: a user reads only their own rows, only admins write. Creator and `hidden` cannot be changed by a non-admin (guard triggers). **No amount oracle**: any UPDATE that names `sum`, `hours` or `total` (`BEFORE UPDATE OF` trigger) is refused for a non-admin without amounts access to that record, whatever the value, so a writer with masked amounts cannot learn them by guessing; the app does not send amount columns for such a writer.

### How the app uses it: request context

The app runs every database operation as `lit_app` for the signed-in user, over the same `DATABASE_URL` (no new credential):

- `src/hooks.server.ts` reads the session, looks the user up _as that user_ (an unknown or inactive user is invisible, so "no user") and wraps `resolve(event)` in `runAs(userId | null, ...)` (`src/lib/server/db/context.ts`, an `AsyncLocalStorage`). Every load, action and endpoint inherits it.
- `src/lib/prisma.ts` exports `prisma`, a Prisma client extension: each operation (model or raw) runs in one transaction that first does `set_config('role', 'lit_app', true)` and `set_config('app.user_id', <user>, true)`. Both settings are transaction-local, so concurrent requests cannot leak into each other and a pooled connection comes back clean (a concurrency test interleaves five users over 300 operations). `runAs` awaits inside on purpose: Prisma promises are lazy and would otherwise run after the context is gone.
- **No context means nobody**: outside a request the scoped `prisma` sees empty tables and every write is refused. Login uses the definer functions `lit_login_users()` and `lit_resolve_user()` (no table access). Migrations, `prisma/seed.ts`, scripts and test fixtures use the owner connection, `prismaOwner` (ESLint confines importing it to tests and fixtures).
- `sum`, `hours` and `total` are never selected by Prisma (global `omit`; `lit_app` has no column privilege). `src/lib/server/db/amounts.ts` reads them, with `masked` and `canWrite`, from the view `lit_record_amount`; the dashboard and the type editor's per-column counts do the same. The UI shows a masked amount as **Hidden**, which is different from an empty one.
- The database decides, the app reflects it: a record the user cannot read is a 404, a record they can read but not write opens read-only (disabled form, no Save), an edit or delete they are not allowed to make is a 403 or a form error, never a 500. Only an admin picks or changes a record's creator (the field is read-only for everyone else); types are admin-write (the type screens are read-only for non-admins); the **Admin** screen (`/admin`: users with admin flag and status, groups and memberships, grants with a scope picker, level and hide-amounts) is admin-only, absent from the navigation for everyone else, and refuses to demote or deactivate the last active admin. Hard-deleting a record also deletes its project links (the foreign key cascades as the table owner, so links to projects the user cannot read go too). The last active admin is protected by a database trigger (`lit_guard_last_admin`, advisory lock), so two concurrent demotions cannot both succeed.
- Legacy repo tests run on the owner connection through `LIT_DB_OWNER_FALLBACK=1` (set by the vitest `server` project only; the app refuses to start with it set anywhere outside vitest, whatever `NODE_ENV` is). Tests of the RLS behaviour use `runAs`.

- The scoped `prisma` refuses interactive transactions (`$transaction(async tx => ...)`) with an error: every operation would run in its own transaction, so the callback would not be atomic. Use nested writes, the array form `$transaction([...])` or one raw statement.
- The app refuses to start with a missing, short or placeholder `AUTH_SECRET` (the value in `.env.example` included). Generate one: `openssl rand -base64 32`.

### Known limits

What this model does **not** protect against, so nobody assumes it does:

- **F3, owner DSN + `SET LOCAL ROLE`.** The app connects as the table owner and drops to `lit_app` per transaction. Any raw SQL that reaches the connection can `RESET ROLE` (back to the owner, no policies) or `set_config('app.user_id', <an admin>, true)`. The model is only as strong as "no user-controlled SQL"; today every raw query is a tagged template with bound parameters. The fix is a separate LOGIN role for the app that is a member of `lit_app` only (and has no right to `SET ROLE` to the owner); it needs a new credential and deploy change, which was deliberately not part of this rollout.
- **F4, login is username-only (pre-existing).** `lit_login_users()` lists every active username and `lit_resolve_user()` returns an id with no secret, so anyone who reaches `/login` can sign in as any user, an admin included, and every policy is moot. Fine for a demo; not for real data. Put real authentication (password, SSO) in front before that. The seed data ships an admin (`bfranklin`) for the same reason: never seed a real database.
- **F5, existence and size probes.** A restricted role can tell that a row exists from errors (a duplicate `lit_project.code` of an invisible project, foreign-key errors, `ON CONFLICT DO NOTHING`; ids are random, so they are not guessable) and read table sizes from `pg_class.reltuples` / `pg_stat_user_tables.n_live_tup`. Row contents are not exposed.
- **TEMP and the public schema.** `PUBLIC` has `TEMP` on the database, so `lit_app` and the gateway login can create temporary tables (disk use, no bypass found; `REVOKE TEMP ON DATABASE <db> FROM PUBLIC` if you can). On PostgreSQL 14 and older `PUBLIC` may also have `CREATE` on schema `public`: run `REVOKE CREATE ON SCHEMA public FROM PUBLIC`. The definer functions pin `search_path = pg_catalog, public`.
- **Pre-existing roles.** The migrations create `lit_app` and `lit_gateway` only when missing and print a WARNING when an existing one has LOGIN, BYPASSRLS or SUPERUSER; fix it as the message says.
- **Interactive transactions** on the scoped client are refused (see above).

### Rollout

Deploy the migrations and the app together, in this order:

1. Back up the database.
2. `prisma migrate deploy` with a role that has `CREATEROLE` (see "Deploying the roles"). The old app keeps working meanwhile: it is the table owner and the policies do not apply to it. The old gateway does not: it reads `lit_user` directly, which the new policies refuse, so it fails from this step until step 5. On Vercel, `vercel-build` runs this step as part of the app deploy, so steps 2 and 4 happen together.
3. If the migration printed the `GRANT lit_app TO <owner>` notice, run it once as an admin.
4. Deploy the app. From this version it is a client of `lit_app`: without step 3 every request fails closed.
5. Deploy the gateway **with** it: the gateway needs the new migration (it uses `lit_resolve_user` and the grant model) and the app and gateway must agree on the same rules.

Rollback: redeploy the previous app (it connects as the owner, unaffected by the policies). The database changes are forward-only.

### Test it: the exact oracle

`scripts/rls-oracle.ts` migrates a throwaway Postgres, loads data, adds a seeded random overlay (admins, inactive users, groups, memberships, 20-80 grants over all scopes and levels, hidden and inactive records, amounts, extra links), and for every user plus the anonymous and an unknown user compares what `lit_app` and `lit_gateway` can see, update, delete and insert (records, projects, links, users, types, groups, memberships, grants) and which amounts are masked, against an independent oracle in TypeScript that calls no policy or function. It also checks that the anonymous, inactive and gateway roles cannot write, that a non-admin cannot write admin tables, set `isAdmin`, grant itself access, change a creator or read `sum`/`hours`/`total` directly. Every overlay runs in a transaction that is rolled back. Any mismatch exits 1.

It also covers **record history**. Owner-loaded data makes no history, so after each overlay the oracle makes some the way the app does: about 70 writes as random active users (role `lit_app`, `app.user_id` set): record inserts, field edits, saves that change nothing, amount-only edits, hide, edit, link, un-hide, project links added and removed, hard deletes with their cascades and admin redactions. Writes the database refuses are counted as refused and change nothing. The oracle keeps its own log of the writes that succeeded and derives from it, without reading `lit_history`, what `lit_record_history` must return to every user (admins, inactive, anonymous, unknown too) for every record touched, a few untouched ones and an unknown id: the rows, their order, actor, `data` and `changed`, with the README's visibility rules (readable now, allowed columns, masked amounts, hidden period, links by project and by the record's hidden state when written, no REDACT row for non-admins). Forced scenarios run on every seed (an admin is re-activated for the history phase when all are inactive): amounts-only edits, saves that change nothing, a mixed edit, an owner write of a value no snapshot holds, a redaction and an edit after it, on a record a masked and an unmasked reader can both read; a record the owner hid, linked while hidden and un-hidden by the app (hidden state inferred from the later row); one the app hid and linked and the owner un-hid (from the earlier row); one linked and deleted while hidden, one linked and edited while hidden, un-hidden by the owner and hidden again by the app (from the nearest later row, not the re-hide), and one linked and left hidden (only reachable for admins, so the oracle also reads `lit_history` as the owner and checks every row, and `lit_history_hidden_at` for every link row, against its write log). Every user reads all of those, a few special records (deleted, redacted, hidden) and `--history-records` (default 2) other written ones. Small pages walked with `before_id` must equal the whole list, and the `max_rows` and `before_id` edges are checked. Negative checks: the gateway cannot call the door, nobody can touch `lit_history` or its sequence, an id with history (deleted by an app write, or by the owner with only link history) cannot be reused, redaction is refused for non-admins, ids `id`/`hidden`, unknown columns and records without history.

`--mutate <name>` rewrites one function in the throwaway database with one rule removed; the run must then exit 1, and one that still passes means the oracle misses that rule. Door: `hidden-data`, `hidden-changed`, `link-hidden-at`, `link-project`, `redact`, `masked-update`, `changed-mask`, `columns-allow-list`, `can-read`, `before-id`, `project-can-read` (the project door). Attachment rows in the parent's history: `file-read` (a file row needs read on the file itself, the parent gives nothing), `file-hidden-self`, `file-hidden-parent`, `file-columns`, and in their capture `file-noop-skip`. Record arms of `lit_record_ids`, one removed at a time (files have no arm of their own and no parent arm, so these are their doors too): `arm-creator`, `arm-assignee`, `arm-project-creator`, `arm-project-assignee`, `arm-grant-type`, `arm-grant-person`, `arm-grant-assignee`, `arm-grant-record`, `arm-grant-project`. Capture: `noop-skip`, `d2-skip`. Id guard: `id-reuse`, `id-reuse-links`. Hidden state of a link: `hidden-at-earlier`, `hidden-at-infer`, `hidden-at-nearest`, `hidden-at-current`. Redaction: `redact-body`, `redact-admin-only`, `redact-id-hidden`, `redact-columns`, `redact-needs-history`, `redact-sticks` (later snapshots), `redact-live` (a live value no snapshot held).

```sh
bun scripts/rls-oracle.ts                          # starts a Docker postgres on 127.0.0.1:5490-5499, generated data (25 seeds) and the Franklin and Jefferson seeds (3 seeds), removes the container
bun scripts/rls-oracle.ts --data generated --seeds 100
bun scripts/rls-oracle.ts --db postgresql://postgres:pw@127.0.0.1:5491/lit_rls_x   # your own throwaway server
```

Needs Docker (or `--db`), bun, and for the Franklin and Jefferson data a checkout of lit-crm-seeds at `../lit-crm-seeds` (`--seeds-dir`). The script only accepts loopback hosts, never port 5433, database names starting `lit_rls_`, and never the databases named in `DATABASE_URL`, `DIRECT_URL` or `TEST_DATABASE_URL`. The delete probes switch off foreign-key triggers inside a savepoint, so the server user must be a superuser (true for the Docker image).

### Deploying the roles

Create a login role for the gateway outside migrations, with your own password and a connection limit that matches the gateway's pool:

```sql
CREATE ROLE lit_gateway_login LOGIN PASSWORD '<password>' NOSUPERUSER NOBYPASSRLS CONNECTION LIMIT 8;
GRANT lit_gateway TO lit_gateway_login;
ALTER ROLE lit_gateway_login SET statement_timeout = '5s';
```

The connection limit leaves headroom over the gateway's pool of 5. The statement timeout stops one expensive question (a full amounts read costs seconds on large data) from holding a connection. `groundtruth/delivery/lit-crm-gateway/setup_role.sql` runs the same statements.

The Groundtruth gateway in `groundtruth/delivery/lit-crm-gateway` connects as that login role. Things to know when you deploy:

- **The migrating role needs `CREATEROLE`** (or be a superuser): the migration creates `lit_gateway` and `lit_app` unless they exist and runs `GRANT lit_app TO <migrating role>` so the app can `SET ROLE lit_app`. If a role already exists and the migrating role cannot grant it, the migration prints the `GRANT` an admin must run. Roles are cluster-wide, so a second database in the same cluster reuses them.
- **Anonymous reads of `lit_user` are gone.** The login picker and the gateway's identity lookup use `lit_login_users()` and `lit_resolve_user(username)`.
- **`PUBLIC` holds `TEMP` on the database by default**, so the gateway role can create temporary tables. They are private to its session and hold nothing it could not already read. As a hardening step run `REVOKE TEMP ON DATABASE <db> FROM PUBLIC;` (not in the migration, since it would also remove temp tables from every other non-owner role). Roles that relied on `PUBLIC` for `TEMP` then need an explicit `GRANT TEMP ON DATABASE <db> TO <role>`.
- **Table sizes are not hidden from the restricted roles.** `pg_stat_user_tables.n_live_tup`, `pg_class.reltuples` and `EXPLAIN` row estimates report totals whatever the policies say.

## Record history

Every change a signed-in user makes to a record, or to its project links, is written to `lit_history` by database triggers (migration `record_history`): the row after an insert or update, the row as it was for a delete, and for an update the names of the columns that changed (`changed`, `updatedAt` excluded; a save that changes nothing else writes nothing). The record page (`/data/[id]`) shows the first page (50, newest first) in a History panel under the record; older pages load with a Load more button (`GET /data/[id]/history?before=`). There is no backfill: **history starts when the migration is deployed**. The table is closed (row-level security with no policy, every privilege revoked from the app and the gateway); the only door is `lit_record_history(record_id, before_id, max_rows)`, which the app role may call.

- **Actors are unverified until real authentication.** The actor is `app.user_id`, which comes from the username-only login (see F4 in "Known limits"): anyone who can reach `/login` can act, and be recorded, as any user. The history is as trustworthy as the login.
- **Owner writes are not logged.** With no acting user (seeds, scripts, the oracle, migrations, or an unknown or inactive user id) nothing is captured. Only what users did through the app is history.
- **Who sees what.** A non-admin reads a record's history only while they can read the record now, only the columns the app role may SELECT (plus the amounts when they may see amounts), newest first, 50 rows per page (200 at most; `before_id` is the cursor). Project links need the project to be readable too. An update whose only visible change is a masked amount is not shown. Nothing from the period a record was hidden is shown to non-admins (rows with `hidden` set, and the un-hide). Admins see everything. History of a deleted record stays, for admins.
- **Deleting is not erasing.** A deleted record's last state is kept in its DELETE row. The only way to remove a value is `lit_history_redact(record_id, fields)`, callable by an admin only: it sets those fields to JSON null in every snapshot of that record and writes one REDACT row (who, which fields; visible to admins only). `changed` still shows that the field changed, not to what. `id` and `hidden` cannot be redacted. Redaction rewrites `lit_history` only, never the record. It also sticks: the redacted values (from the snapshots and the live record) are kept as SHA-256 digests in `lit_history_redaction`, and every later snapshot of that record shows such a value as null, so the next save, which copies the whole row, cannot bring it back. A new value of a redacted field is recorded as usual. To remove the value from the record itself, edit the record too.
- **Record ids cannot change** (a guard trigger): history is keyed by the id, with no foreign key, so it outlives the record. For the same reason an app write cannot insert a record with an id that already has history (otherwise its creator could read a deleted record's past). Owner writes (seeds, restores) are not guarded; seeds never write `lit_history`.
- **Links follow the record's hidden period.** A project link written while the record was hidden stays admin-only after the record is visible again. The state at a link row comes from the latest earlier record row; with none (the record was made by an owner write) it is read from the nearest later update or delete of the record (the state just before it), else the record's current state (`lit_history_hidden_at`, reusable for later link tables). Because owner writes are not logged, an owner who hides and un-hides a record leaves no trace, and links made in between show as visible.
- **Redacting a record with no record history is refused**, so no orphan REDACT row appears. The history id sequence is global and has gaps (rolled-back writes consume ids); ids order rows but do not count them.

## Record templates

A template is an ordinary record of the built-in `record-template` type (a system type, seeded by `lit_seed_system_types()`), not a status or a flag on the record. Its `title` is the label (labels need not be unique); its `text` holds a JSON snapshot `{ typeId, fields, projectIds }` of the target type's non-amount layout fields and project links. The amount fields the target layout writes live in the template's own `sum` / `hours` / `total` columns, so the amount door masks them like any record's. Never copied: id, creator, createdAt, version, status.

Because it is a record, the usual rules apply: private to its creator, shared by grants (a `hideAmounts` grant hides the amounts), and the gateway sees nothing of it. The `system` flag keeps templates out of the default list, search, totals and dashboards; choosing `record-template` in the `/data` type filter is the "templates" filter. Saving a template skips required-field validation (only the label is required). The new-record form lists the templates whose `typeId` is the chosen type and prefills the layout fields and project links, dropping fields the layout no longer has and projects the user cannot read.

## Export (CSV and XLSX)

The Export menu on `/data` downloads the list as it is filtered and sorted: it links to `/data/export?<the list's params>&format=csv|xlsx` (paging dropped). The server re-parses the params with the list's parser and reads the records with the list's WHERE and order in keyset pages of 500 through the scoped client (`src/lib/server/export/recordExport.ts`), so an export holds exactly the rows the signed-in user's list shows (RLS, hidden records, the owner rule). The file is streamed, never built in memory.

- **Columns.** One type filtered: that type's layout fields, labelled and ordered as in the layout. Several or all types: the layout fields every type shares, then Type, Creator, Assignee, Projects, Created.
- **Values.** Dates are ISO (`2026-12-10`), numbers plain (`12.5`, no grouping or currency), lists joined with `|`.
- **Amounts** come only through the amount door. A record whose amounts the reader may not see has empty amount cells (never 0), and the amount column headers say how many records were withheld.
- **CSV** is UTF-8 with a byte-order mark. The delimiter follows the UI language: `;` for Latvian (where Excel expects `,` as the decimal separator), `,` for English. Text that a spreadsheet would run as a formula (`=`, `+`, `@`, `-` not followed by a digit) gets a leading `'`.
- **XLSX** is written row by row with exceljs' streaming `WorkbookWriter`, one sheet; numbers are number cells, text is never a formula.
- **Cap: 20 000 rows** (`EXPORT_ROW_CAP` in `src/lib/records/export/limits.ts`). Above it the menu shows a message instead of the downloads, and the endpoint answers 413 before streaming anything; narrow the filters to export.

## File storage (attachments)

Uploaded files are records of the built-in system `file` type (LIT-31); their bytes live in a blob store behind one interface, `FileStorage` (`put` / `get` / `delete` / `headUrl`, in `src/lib/files/storage/`). A file record's `references` holds `storage:<key>`, where the key is a random uuid generated by the server (never a user-supplied name). The storage layer knows nothing about users: every download and thumbnail endpoint authorises through the scoped client first, and an unreadable file is a 404.

- **Who sees a file**: a file has its own permissions, like any record (decision-2): admins, its creator and assignee, grants by type, person, record or project, and the projects it is linked to (their creator, assignee and grantees). Access to the parent record gives nothing on its files, and a file's access gives nothing on its parent. Attaching a file to a record (or moving it off one) needs WRITE on that record; renaming, trashing or restoring it needs WRITE on the file itself. Hidden files are admin-only, the gateway never sees a file, a file cannot be attached to a file, no record changes into or out of the `file` type, and deleting a record deletes its files. Amounts of a file follow the same rules.

- **Backend** is chosen by `FILE_STORAGE`:
  - `local` (default): files under `FILE_STORAGE_DIR` (default `.data/files`, gitignored), sharded by the key's first two characters, with a `<key>.json` sidecar holding the type. Written to a temp file and renamed, and streamed back by the app.
  - `s3`: any S3-compatible bucket via `@aws-sdk/client-s3`. Needs `S3_BUCKET` and `S3_REGION`; optional `S3_ENDPOINT` (MinIO, R2, ...), `S3_FORCE_PATH_STYLE=1`, `S3_PREFIX`, and `S3_ACCESS_KEY_ID` + `S3_SECRET_ACCESS_KEY` (both or neither; neither uses the SDK's default credential chain). Downloads redirect to a presigned GET valid for 60 seconds, handed out only after the authorisation check and carrying the app's `Content-Disposition` and `Content-Type`.
  - An unknown backend or incomplete S3 settings throw at the first file request.
- **Limits** (`src/lib/files/limits.ts`): 20 MB per file, 10 files per upload, filenames up to 200 bytes. An upload is refused whole if any file is empty, too large or of a type outside the allow-list: raster images and SVG, PDF, Word/Excel/PowerPoint (OOXML and legacy), OpenDocument, RTF, plain text, CSV, Markdown and zip. HTML and scripts are never accepted.
- **Filenames** are reduced to their last path segment, NFC-normalised, stripped of control, reserved (`<>:"/\|?*`) and bidi-override characters, trimmed of leading/trailing dots and spaces, and truncated keeping the extension; an empty result becomes `file`.
- **Downloads** carry `Content-Disposition` (an ASCII fallback plus RFC 5987 `filename*`), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox` and `Cache-Control: private, no-store`. Only common raster images may be shown inline; SVG, PDF and everything else are attachments.
- **File records** (`src/lib/server/repos/files.ts`): `createFile` writes the blob first, then the record through the scoped client (so the database decides whether the user may attach to that parent or project); if the record write fails, every blob it would have named (body and thumbnail) is deleted. Trash and restore are the LIT-23 deactivate/restore. `purgeRecord` (of a file or of any record with files) reads the blob keys before the delete through `lit_record_file_blobs(id)`, a definer door that answers only someone who may write the record and includes hidden files, then deletes the blobs once the rows are gone; a blob that fails to delete is logged and left as an unreachable orphan.
- **Endpoints** (LIT-31; all answer 401 JSON when signed out, and a file or parent the user cannot read is a 404, a parent they can read but not write is a 403, both decided by the database through the scoped client):
  - `GET /data/[id]/files[?status=INACTIVE|all]` lists a record's files (`{files}`; never the storage key). `POST /data/[id]/files` takes a multipart `files` field (several): the whole upload is checked against the limits first (400 `{error:'refused', refusals}`, nothing stored), then each file is created in turn (201 `{files}`).
  - `GET /files/[id]` downloads (`?inline=1` shows inline-safe types only, everything else, SVG and PDF included, is an attachment; every response carries `nosniff`, a sandboxing CSP and `no-store`; S3 answers with a short-lived presigned redirect after the check, local storage streams). `DELETE /files/[id][?version=]` trashes it, `POST /files/[id]/restore[?version=]` restores it (409 on a stale version).
  - `GET /files/[id]/thumb` serves the WebP thumbnail. `sharp` makes it once at upload (longest edge 320 px, never enlarged, never for SVG); a file that is not a decodable raster image is stored without one. Width and height of the original are kept in the file metadata.
  - Adding, trashing, restoring, renaming and permanently deleting a file appear in the parent record's history (`tableName` `lit_record_file`, written by `lit_capture_file_history()`); `lit_record_history` shows them to whoever may read both the parent and the file itself (a permanently deleted file: admins only), and only to an admin for a hidden file or a hidden period.
  - The `file` field kind (layout builder) stores nothing on the record: its files are child records. It is skipped by the form schema, defaults, exports and table columns.
  - Project files (LIT-32): `GET /projects/[id]/files[?status=INACTIVE|all]` lists a project's own files and then the active attachments of its active, readable records (each with its record, `record: null` for a project file); `POST` uploads project files (same multipart limits; a reader gets 403, an unreadable project 404). `GET /projects/[id]/files/zip?id=..&id=..` streams the selected files as one zip (fflate, entries read from storage one at a time, duplicate names made unique); files not in the user's tab are left out, an empty selection is 404, and more than 200 files or 500 MB is refused with 413 (`zip_files` / `zip_bytes`) before streaming. `PATCH /files/[id]` renames (`{name, version?}`, needs WRITE); `POST /files/[id]/purge` deletes a trashed file for good (409 if active).
  - Project file changes (add, rename, trash, restore, delete) appear in the project's history as `file` rows (`tableName` `lit_project_file`); a file hidden at the time is shown to admins only.
  - **Deployment limit:** the upload goes through the app, and Vercel functions (adapter-vercel) cap a request body at about 4.5 MB, below the 20 MB per-file cap (`MAX_FILE_BYTES`). Larger uploads need a self-hosted server, or a direct-to-bucket presigned upload (not built).
- **Tests** never use a live bucket: the S3 backend is tested against a client whose `send` is mocked (presigning is local), the local backend on a temp dir.

## itcrm import (LIT-35)

`bun run import:itcrm <sqlite file | mysqldump file> --db <postgres url> [--admin <login>] [--files <dir>] [--dry-run] [--i-mean-it]` (code in `scripts/import-itcrm/`) loads an itcrm database into lit-crm on the owner connection given by `--db`.

- **Sources** go through one reader interface: an SQLite file (detected by its header, read with `node:sqlite`, read-only) or a MariaDB `mysqldump` text file. A live MariaDB URL is refused: dump it first.
- **Safe target**: `--db` is required and never defaults to `DATABASE_URL`; it is refused when its host is not local (loopback or a unix socket) or when it is the same database as `DATABASE_URL`. `--i-mean-it` overrides those two refusals.
- **`--dry-run`** reads the source and the target's natural keys (usernames, type and project codes, `itcrm:<Table>:<id>` references) and writes nothing. It prints per table how many rows were read and would be created, updated or skipped, the skipped tables and dead Data columns, how many records become visible to one person alone (IDPerson -> `ownerId`) per person, and every anomaly: dangling ids, logins that differ only by case, empty required fields, unparsable dates, unmapped statuses, and values that cannot be stored.
- Dates are Europe/Riga wall-clock times converted to UTC; `0000-00-00...` and `2000-00-00...` mean no date.
- **Entity import** (without `--dry-run`; needs `--admin <login>`, who owns the imported saved filters): one transaction per table, in the order Users, Types, Orders, Data, Filters, so a failure rolls back only its own table and the output says which tables were done. Natural keys: lower-case username, type code, project code, and the `itcrm:<Table>:<id>` reference on records. It is idempotent: a re-run updates what exists (record fields are overwritten) and creates nothing new; the generated itcrm layout is set on new types only and never overwritten on a re-run.
- Mapping rules: Status 1 becomes ACTIVE, 0 and -1 become INACTIVE (Data, Types, Orders, Filters); Data with Status 10 becomes a record-template record; IDPerson becomes `ownerId` as a plain value (no access meaning; the dry run reports no owner-only counts). Saved filters that cannot be stored (for example an IDPerson filter) are reported as anomalies. Owner writes are not in record history.
- **History import** (runs after the entity import in the same command; `--dry-run` prints a History section with the counts and anomalies). The `Changes` column of Data and Orders (a PHP `serialize` of `{ "Y-m-d H:i:s" (Riga local time): entry }`, read by `php.ts`) becomes `lit_history` rows with the original timestamp and actor: `lit_record` UPDATE rows (`changed` = the mapped columns, `data` = those values plus `ownerId` as it was at that moment, replayed from the record's current owner back through each IDPerson change), `lit_project_record` DELETE and INSERT rows for an IDOrder change, and `lit_project` UPDATE rows for an Orders entry. Each entry's `Field: "old &rarr; new<br/>"` is split on the first arrow; unknown fields are dropped and counted. The actor is the entry's `User` (`<id> <login>`), or null when that user was not imported. `data_auditing` snapshots (the Data row before each update, with no time or actor) are paired with `Changes` entries walking from the newest end by equal field sets; a snapshot that cannot be paired is skipped and counted as "no time/actor". Templates and records that were not imported get no history. A `Changes` value that cannot be read, or an owner change whose IDPerson login is not a known user, skips that record's history and is reported as the anomaly `bad-history`.
  - Every row carries `data.itcrmHistory` (`<Table>:<id>:<date key>[:del|:ins]`), so a re-run creates only entries that are not there yet.
  - The history is written in one transaction in chunks of 1000. The importer writes only `lit_history`, which the capture triggers never fire for; as designed, the three capture triggers (`lit_record`, `lit_project_record`, `lit_project`) are disabled inside that transaction and enabled again at its end, and afterwards the importer checks in `pg_trigger` that all three are enabled, whether the transaction committed or failed.
  - The history panel reads these rows through the existing record and project history queries (`listRecordHistory`, `listProjectHistory`), which the server tests run under `runAs`.
- **Files** (`--files <dir>`, after the history import; a dry run with `--files` prints only the files plan). The directory is itcrm's file root, read as `rindubildes/<DataID>.jpg` and `<order code>/...`; the blobs go through the app's storage interface (`FILE_STORAGE` and friends, as above), the records are the system `file` type.
  - `rindubildes/<DataID>.jpg` becomes the primary image of that record's file children, with its `photo_tagger` rows as annotations (itcrm positions are pixels on a fixed 800x600 box, converted to fractions and clipped to the image; an empty message or a box outside the image is a `bad-tag` anomaly and is skipped; the annotation has no author because `photo_tagger` has none). An existing pinned primary image is kept.
  - `<order code>/...` at any depth (case-insensitive when unambiguous) becomes a project file of that project; the subfolder path is lost, only the file name is kept.
  - Skipped, with the reason listed: hidden names, the `-atkritne` trash folder, top-level files, folders that are not an imported order code, images of Data that is not imported or is a template (templates get no files), and files the app refuses (type outside the allow-list, empty, over 20 MB; also a `bad-file` anomaly).
  - Each file record's `createdAt` is the file's mtime, its creator is empty, and it carries an `itcrm:file:<relative path>` reference, so a re-run creates 0. The records are written in one transaction; when it fails, every blob this run wrote is deleted. Owner-connection writes are not captured, so the parent shows no "file added" history entry.
- **Verification report** (printed after every real run; the command exits 1 on a mismatch): rows by status, expected from the source against the target, for Users, Types, Orders, Data, Templates, Filters and, with `--files`, Files; and `sum(Sum)`, `sum(Hours)`, `sum(TotalPrice)` per type code within rounding (0.005 per row). Templates are left out of the per-type sums.
- Never run it on real itcrm data in development: tests use the itcrm dev fixture (`docker/schema.sql` + `seed.sql`) loaded into a temp SQLite file, and synthetic dumps.

## Translations

Message keys are `humanId()` values from `@inlang/sdk`. Add each key to every file in `messages/`, then use it as `m.<id>()`:

```sh
node -e "import('@inlang/sdk').then(m => console.log(m.humanId()))"
```

## Building

```sh
bun run build
bun run preview
```

Vercel runs `vercel-build`, which applies migrations with `prisma migrate deploy` and builds. The build does not read `.env.example`: every variable comes from the Vercel project. With Vercel's Neon integration, the app connects with the pooled `DATABASE_URL` and migrations use `DATABASE_URL_UNPOOLED` (`prisma/migrationUrl.ts` picks `DIRECT_URL`, else `DATABASE_URL_UNPOOLED`, else `DATABASE_URL`), so no `DIRECT_URL` is needed; set `AUTH_SECRET` yourself. Neon's default owner role (`CREATEROLE`, not a superuser) can apply every migration on an empty database (checked on Postgres 17). Before that it runs `bun run ext sync`, which installs the extensions `lit-crm.extensions.json` lists (by default the `franklin` extension from lit-crm-seeds at a pinned commit, so production has the demo renderers and per-user dashboards); see [Project manifest](#project-manifest-lit-crmextensionsjson).

### Access gate (`LIT_ACCESS_PASSWORD`)

lit-crm ships unauthenticated: sign-in is username-only, so anyone who reaches `/login` can sign in as any user. That is the default on purpose (a fresh deploy is a working demo); auth is each project's own. Until a project adds it, the optional access gate (`src/lib/accessGate.server.ts`, first in `src/hooks.server.ts`, before extension hooks) can put one shared password in front of the whole site:

- `LIT_ACCESS_PASSWORD` set: every request needs HTTP Basic auth with that password (any user name).
- Not set, empty or `off`: no gate, in every environment.

With GitHub login on the gate is not applied; see [Sign in with GitHub](#sign-in-with-github-github_client_id-github_client_secret).

The login picker shows an **Admin** badge on admins (`lit_login_users()` returns `isAdmin`).

### Sign in with GitHub (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`)

Opt-in real authentication for a deployed project. Create a GitHub OAuth App (Settings, Developer settings, OAuth Apps) whose **Authorization callback URL** is `https://<your host>/login/github/callback`, then set:

- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` both set: GitHub login is **on**. `/login` shows only "Sign in with GitHub"; the username picker's POST is refused (403) on the server, not just hidden; the HTTP Basic access gate is **not** applied (GitHub is the gate, so `LIT_ACCESS_PASSWORD` can be dropped).
- Neither set: **off**, everything works as described above (picker, optional access gate).
- Only one set: the app refuses to start, so a typo cannot leave the site on the open picker.

The flow: `/login/github` redirects to GitHub with a random `state` (also kept in a 10-minute httpOnly, SameSite=Lax cookie, secure on https) and no scope; `/login/github/callback` checks the state, exchanges the code with GitHub on the server, reads the GitHub user (`GET /user`) and sets the usual session for the mapped lit-crm user. The client secret and the GitHub access token are never logged, sent to the browser or stored; the token lives for that one request. `redirect_uri` is derived from the request origin, so register one OAuth App per environment (production, preview/staging host).

**Who may sign in** is the project's allowlist, and core's default is empty: turning GitHub login on admits nobody until the project lists accounts. It maps a GitHub login (case-insensitive) or, sturdier because logins can be renamed and reclaimed, `id:<numeric GitHub id>` to a lit-crm username. The seam is an extension file core never edits, so it survives template merges: `src/extensions/<id>/githubLogin.ts` exports `githubAllowlist`, discovered like the other extension exports (several extensions merge; an account listed twice fails at startup).

```ts
// src/extensions/my-ext/githubLogin.ts
export const githubAllowlist: Record<string, string> = {
  octocat: 'alice', // GitHub login -> lit-crm username
  'id:583231': 'bob', // numeric GitHub id -> lit-crm username
};
```

A sign-in is refused (no session, a message on `/login`) when the account is not listed, when the lit-crm user does not exist, or when the user is not `ACTIVE`. With GitHub login on, an extension's `shell.Login` is not shown (the button replaces it).

### First run: users and demo data

A fresh database gets only what the migrations create: the schema, the row-level security roles (`lit_app`, `lit_gateway`) and the three built-in system types (`saved-filter`, `record-template`, `file`). There are no users, projects or records, so `/login` shows "No users yet." and nobody can sign in.

**Create the first admin** once, as the database owner (Neon's SQL editor, or `psql` on `DATABASE_URL_UNPOOLED`):

```sql
INSERT INTO lit_user (id, username, name, "isAdmin", "updatedAt")
VALUES (gen_random_uuid()::text, 'admin', 'Admin', true, now());
```

Sign in as that user and add everyone else, groups and grants under **Admin** (`/admin`).

**With franklin** (the default `lit-crm.extensions.json`): `ext sync` installs only the extension, meaning the Franklin renderers, per-user dashboards and messages. It loads no data. To get the demo corpus, run the lit-crm-seeds loader against the database (see [Franklin and Jefferson demo data](#franklin-and-jefferson-demo-data)). It **deletes all users, projects, types and records** first, so run it before you create your own users, and never on a database with real data. The corpus brings its own users; if none of them is an admin, set `"isAdmin" = true` on one with SQL as above.

**Without franklin** (remove its entry from `lit-crm.extensions.json`): the same empty database. Types use the default record view and every user gets the generic dashboard.

For local development, `bunx prisma db seed` loads the small fixture instead (admin `alice`, plus `bob`). It is destructive too: never point it at a deployed database.
