---
id: LIT-47
title: 'Type-scoped record routes: /data/[type code]/[record id] with renderer lookup'
status: To Do
assignee: []
created_date: '2026-12-16 14:33'
labels:
  - ow-deliver
dependencies: []
ordinal: 43000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Today a record has two core routes keyed only by id: /data/[id] (edit) and /page/[id] (read). Move to /data/[typeCode]/[id] (read view, renderer chosen by the type's rendererId, falling back to the default) and /data/[typeCode]/[id]/edit. Type.code is unique (prisma/schema.prisma). Keep /data/[id] and /page/[id] as redirects to the new URLs (look up the record's type); the redirect must also carry the record's files/history subroutes. About 40 call sites link the old routes (grep "/(app)/data/[id]" and "/(app)/page/[id]" in src and in ~/projects/lit-crm-broki); migrate them in a second step. A wrong type code for a real id redirects to the right one (404 only if the id does not exist). Respect row-level security as the old routes do. Extensions (Broki) will register a per-type detail page through the same renderer lookup, so the car page can live at /data/car/<id>.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 New routes serve read and edit by type code and id; renderer picked by type, default otherwise
- [ ] #2 Old /data/<id> and /page/<id> redirect (incl. files and history subroutes); wrong type code redirects to the right one
- [ ] #3 All in-repo links use the new URLs; unit and e2e tests updated and passing
- [ ] #4 docs updated (extension renderer lookup by route)
<!-- AC:END -->
