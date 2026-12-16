---
id: LIT-50
title: Fresh-eyes verification of the customer starter
status: To Do
assignee: []
created_date: '2026-12-16 14:36'
labels:
  - customer-starter
  - ow-deliver
dependencies:
  - LIT-42
  - LIT-43
  - LIT-44
  - LIT-45
  - LIT-46
priority: high
ordinal: 47900
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Independent check by a session that built none of it that a new customer can be live from one command and link, safely.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 From an empty directory the preset yields a working branded app and invite link; chat history survives reload
- [ ] #2 Username-only login cannot reach the admin in customer mode; customer cannot see other threads or admin screens
- [ ] #3 bun run check, lint and unit tests pass; findings are filed as tickets
<!-- AC:END -->
