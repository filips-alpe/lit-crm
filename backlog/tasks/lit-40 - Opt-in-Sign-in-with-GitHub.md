---
id: LIT-40
title: Opt-in Sign in with GitHub
status: Done
assignee: []
created_date: '2026-12-13 22:28'
updated_date: '2026-12-13 22:28'
labels: []
dependencies: []
ordinal: 36000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Opt-in GitHub OAuth login for deployed projects, replacing the username picker and the HTTP Basic gate when GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set. Default allowlist is empty; a project supplies GitHub account -> lit-crm username from src/extensions/<id>/githubLogin.ts.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 With both env vars set /login shows only Sign in with GitHub and the picker POST is refused (403)
- [x] #2 With both env vars set LIT_ACCESS_PASSWORD gate is not applied; with neither set behaviour is unchanged; with one set the app refuses to start
- [x] #3 OAuth flow: random state in short-lived httpOnly SameSite=Lax cookie checked on callback, code exchanged server-side, secret and token never logged or stored
- [x] #4 Allowlist (login case-insensitive or id:N -> username) comes from an extension file, default empty; unlisted, missing or inactive user is refused with a message and no session
- [x] #5 Unit tests cover state mismatch, missing code, exchange failure, unlisted, inactive, success, picker refused, gate skipped, off unchanged; check, lint and unit green
- [x] #6 README section and .env.example document it
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Seam: src/extensions/<id>/githubLogin.ts exports githubAllowlist (login or id:N -> username), discovered by src/extensions/githubAllowlist.server.ts. Logic in src/lib/githubLogin.server.ts (fetch and user lookup injected); routes /login/github and /login/github/callback. Checks: bun run check 0 errors; eslint clean; vitest unit project 688 passed. Not run: server/DB, browser and e2e projects; no live GitHub round trip.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Opt-in GitHub login: on when GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are both set (one alone fails startup). Replaces the picker and the Basic gate; default allowlist empty; allowlist supplied by an extension file. Verified by 35 new unit tests plus check and lint.
<!-- SECTION:FINAL_SUMMARY:END -->
