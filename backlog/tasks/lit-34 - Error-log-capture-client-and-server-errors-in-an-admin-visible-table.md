---
id: LIT-34
title: 'Error log: capture client and server errors in an admin-visible table'
status: To Do
assignee: []
created_date: '2026-11-20 15:53'
labels:
  - itcrm
  - ops
milestone: m-2
dependencies: []
references:
  - ~/projects/itcrm/classes/Json.class.php (ErrorLogger)
  - ~/projects/itcrm/docker/schema.sql (Error)
  - src/hooks.server.ts
  - src/hooks.ts
priority: low
type: feature
ordinal: 30000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
itcrm logs every browser JavaScript error (`window.onerror` posts url, line, message to `Json/ErrorLogger`, stored with time, user and filter type in the `Error` table). lit-crm has no error capture beyond platform logs.

Decide with the owner first whether an in-app table is wanted or an external service (Sentry, Vercel logs) is enough; if the table is wanted, implement the below. Beware personal data in messages and URLs, and abuse of an unauthenticated write endpoint.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Owner decision recorded on this ticket: in-app table vs external service (if external, close the ticket with that note)
- [ ] #2 SvelteKit `handleError` hooks (client and server) write time, user id, route, message, stack (truncated), user agent as records of a built-in `error-log` type created as `hidden` (admin-only visibility, as the README defines it), with no new table; a failure to log never breaks the request
- [ ] #3 The client reporter posts only for signed-in users, is rate-limited and deduplicated, and the endpoint validates and truncates every field
- [ ] #4 An admin-only screen lists errors with filters (route, user, date) and a clear action; non-admins cannot read the records (hidden + RLS; no grant to lit_gateway) and they are excluded from the default list, search and exports
- [ ] #5 Retention: rows older than a documented age are purged
- [ ] #6 Server tests (admin vs non-admin) and a unit test for dedup/rate limit
<!-- AC:END -->
