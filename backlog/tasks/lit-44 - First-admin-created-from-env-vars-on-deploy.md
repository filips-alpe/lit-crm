---
id: LIT-44
title: First admin created from env vars on deploy
status: To Do
assignee: []
created_date: '2026-12-16 09:29'
updated_date: '2026-12-16 14:36'
labels:
  - customer-starter
  - ow-deliver
dependencies: []
priority: high
ordinal: 44000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Creating the first admin needs manual SQL, which slows every new customer setup.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With ADMIN_USERNAME and ADMIN_NAME set, deploying to an empty database creates that admin, who can sign in even with customer mode on
- [ ] #2 Redeploys neither duplicate nor overwrite users
<!-- AC:END -->
