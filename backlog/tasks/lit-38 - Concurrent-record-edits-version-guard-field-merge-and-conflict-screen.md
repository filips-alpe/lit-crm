---
id: LIT-38
title: 'Concurrent record edits: version guard, field merge and conflict screen'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-09 12:10'
updated_date: '2026-12-09 12:10'
labels:
  - core
  - extension
  - urgent
dependencies: []
priority: high
ordinal: 34000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Two people editing the same record must not lose work (the schedule board in lit-crm-broki needs core to refuse stale writes). `updateRecord` takes an optional `expectedVersion` (the record's `updatedAt` as an ISO string) and writes atomically; changes to different fields merge, clashing fields throw `RecordConflictError`. The core record form posts the version and shows a per-field conflict screen. Helpers and error type are exported for extensions (see README, Extensions, Concurrent edits).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Pure merge helper and RecordConflictError with unit tests
- [x] #2 updateRecord with expectedVersion is atomic, merges non-clashing fields, reports deleted vs changed; DB tests pass
- [x] #3 Core form sends the version, conflict screen offers per-field choice and keeps typed input, en and lv text
- [x] #4 README Extensions section documents the version token, error and helpers
<!-- AC:END -->
